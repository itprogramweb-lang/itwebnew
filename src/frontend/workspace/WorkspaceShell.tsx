"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronDown, ChevronRight, Command, X, Maximize2, Menu, Minimize2, Monitor, Moon, PanelLeftClose, PanelLeftOpen, Search, Star, Sun } from "lucide-react";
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
  const [tip, setTip] = useState<{ label: string; top: number; left: number } | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const prefersDark = usePrefersDark();
  const resolved = theme === "system" ? (prefersDark ? "dark" : "light") : theme;
  const me = WORKSPACES[workspace];
  const other = WORKSPACES[workspace === "infrastructure" ? "integrations" : "infrastructure"];
  const all = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const active = all.find((x) => x.id === activeId);
  const favorites = all.filter((x) => prefs.favorites.includes(`${workspace}:${x.id}`));
  const groupKey = (g: NavGroup) => `${workspace}:${g.key ?? g.title}`;
  // The group holding the current page is always open, whatever was remembered, so the active item is never hidden.
  const isOpen = (g: NavGroup) => g.items.some((x) => x.id === activeId) || !prefs.closedGroups.includes(groupKey(g));
  const rail = prefs.collapsed && !mobileOpen;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); return; }
      if (e.key === "Escape") { setFull(false); setMobileOpen(false); return; }
      if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "f") setFull((f) => !f);
      else if (e.key === "t") onTheme(resolved === "dark" ? "light" : "dark");
      else if (e.key === "[") update((c) => ({ ...c, collapsed: !c.collapsed }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onTheme, resolved, update]);

  // Close the drawer and any tooltip when the page changes (adjusting state during render, not in an effect).
  const [seenId, setSeenId] = useState(activeId);
  if (seenId !== activeId) { setSeenId(activeId); setMobileOpen(false); setTip(null); }

  const toggleFavorite = (id: string) => {
    const key = `${workspace}:${id}`;
    update((c) => ({ ...c, favorites: c.favorites.includes(key) ? c.favorites.filter((f) => f !== key) : [...c.favorites, key] }));
  };
  const toggleGroup = (g: NavGroup) => {
    const key = groupKey(g);
    update((c) => ({ ...c, closedGroups: c.closedGroups.includes(key) ? c.closedGroups.filter((k) => k !== key) : [...c.closedGroups, key] }));
  };

  /** Arrow keys move between the visible links and group headers of the sidebar; Home/End jump to the ends. */
  const onNavKey = (e: React.KeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const els = Array.from(navRef.current?.querySelectorAll<HTMLElement>("[data-nav]") ?? []).filter((el) => el.offsetParent !== null && !el.closest("[inert]"));
    const i = els.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? els.length - 1 : Math.max(0, Math.min(els.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
    if (els[next]) { e.preventDefault(); els[next].focus(); }
  };

  const showTip = (label: string, el: HTMLElement) => {
    if (!rail) return;
    const r = el.getBoundingClientRect();
    setTip({ label, top: r.top + r.height / 2, left: r.right + 10 });
  };
  const tipProps = (label: string) => ({
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => showTip(label, e.currentTarget),
    onFocus: (e: React.FocusEvent<HTMLElement>) => showTip(label, e.currentTarget),
    onMouseLeave: () => setTip(null), onBlur: () => setTip(null),
  });

  const renderItem = (x: NavItem, group: string) => {
    const Icon = x.icon;
    const fav = prefs.favorites.includes(`${workspace}:${x.id}`);
    const current = x.id === activeId;
    return (
      <li key={group + x.id} className={w.row}>
        <Link href={x.href} data-nav aria-current={current ? "page" : undefined} aria-label={rail ? x.label : undefined}
          className={cn(w.item, current && w.itemActive)} onClick={() => setMobileOpen(false)} {...tipProps(x.label)}>
          <Icon className={cn("w-4 h-4 shrink-0", w.icon)} aria-hidden /><span className={cn(w.label, "truncate pr-5")}>{x.label}</span>
          {x.hint && <span className={cn(w.label, w.hint)}>{x.hint}</span>}
        </Link>
        {!x.activeFor && (
          <button type="button" tabIndex={-1} className={cn(w.star, fav && w.starOn)} onClick={() => toggleFavorite(x.id)}
            aria-pressed={fav} aria-label={`${fav ? "นำออกจาก" : "เพิ่มใน"}รายการโปรด: ${x.label}`}>
            <Star className="w-3.5 h-3.5" fill={fav ? "currentColor" : "none"} />
          </button>
        )}
      </li>
    );
  };

  const paletteItems: PaletteItem[] = [
    ...all.filter((x) => !x.activeFor).map((x) => ({ key: "nav-" + x.id, label: x.label, hint: "ไปที่หน้า", kw: x.keywords, run: () => router.push(x.href) })),
    ...commands,
    { key: "ws-other", label: other.label, hint: "สลับ workspace", kw: "workspace switch " + other.short, run: () => router.push(other.href) },
    { key: "ws-back", label: "กลับหลังบ้านจัดการเว็บไซต์", hint: "ออก", kw: "dashboard back กลับ", run: () => router.push("/dashboard") },
  ];

  const MyIcon = me.icon;
  return (
    <div className={cn(s.root, w.frame, full && s.fullscreen)} data-theme={resolved} data-density={density}>
      <div className={cn(w.backdrop, mobileOpen && w.backdropOn)} onClick={() => setMobileOpen(false)} aria-hidden />
      <aside className={cn(w.side, rail && w.sideCollapsed, mobileOpen && w.sideOpen)} aria-label={`เมนู ${me.label}`}>
        <div className={w.brand}>
          <span className={w.logo}><MyIcon className="w-4 h-4" /></span>
          <span className={cn(w.label, "min-w-0")}>
            <span className="block text-[13px] font-bold leading-tight truncate">{me.label}</span>
            <span className={cn("block text-[10.5px] leading-tight", s.muted)}>IT RMUTT · Control Center</span>
          </span>
          <button type="button" className={cn(s.btn, s.iconBtn, s.btnGhost, w.drawerClose)} onClick={() => setMobileOpen(false)} aria-label="ปิดเมนู"><X className="w-4 h-4" /></button>
        </div>
        <nav ref={navRef} className={w.scroll} onKeyDown={onNavKey} aria-label="หมวดหมู่">
          {favorites.length > 0 && (
            <div className={w.group}>
              <div className={cn(w.groupTitle, w.groupStatic)}><Star className="w-3 h-3" aria-hidden /><span className={w.label}>รายการโปรด</span></div>
              <ul>{favorites.map((x) => renderItem(x, "fav-"))}</ul>
            </div>
          )}
          {groups.map((g) => {
            const open = isOpen(g);
            const holdsActive = g.items.some((x) => x.id === activeId);
            const GIcon = g.icon;
            const listId = `nav-${workspace}-${(g.key ?? g.title).replace(/\s+/g, "-")}`;
            return (
              <div key={g.title} className={w.group}>
                <button type="button" data-nav className={cn(w.groupTitle, holdsActive && w.groupHasActive)} aria-expanded={open} aria-controls={listId}
                  onClick={() => toggleGroup(g)} {...tipProps(g.title)}>
                  {GIcon && <GIcon className={cn("w-3.5 h-3.5 shrink-0", w.groupIcon)} aria-hidden />}
                  <span className={cn(w.label, "flex-1 text-left truncate")}>{g.title}</span>
                  <ChevronDown className={cn("w-3.5 h-3.5 shrink-0", w.label, w.chev, !open && w.chevClosed)} aria-hidden />
                </button>
                <div className={cn(w.collapse, (open || rail) && w.collapseOpen)} inert={!open && !rail}>
                  <ul id={listId} className={w.collapseInner}>{g.items.map((x) => renderItem(x, ""))}</ul>
                </div>
              </div>
            );
          })}
        </nav>
        <div className={w.foot}>
          <Link href={other.href} className={w.item} data-nav {...tipProps(other.label)}><other.icon className="w-4 h-4 shrink-0" /><span className={cn(w.label, "truncate")}>{other.short}</span></Link>
          <Link href="/dashboard" className={cn(w.item, w.back)} data-nav {...tipProps("กลับหลังบ้านเว็บไซต์")}><ArrowLeft className="w-4 h-4 shrink-0" /><span className={w.label}>กลับหลังบ้านเว็บไซต์</span></Link>
          {/* on phones the page title needs the header, so the theme switch lives in the menu drawer */}
          <div className="sm:hidden px-2 pb-2"><ThemeMenu theme={theme} onTheme={onTheme} /></div>
          <button type="button" className={cn(w.item, w.collapseBtn)} onClick={() => update((c) => ({ ...c, collapsed: !c.collapsed }))} aria-expanded={!prefs.collapsed}
            aria-label={prefs.collapsed ? "ขยายเมนู ([)" : "ย่อเมนูเหลือไอคอน ([)"} {...tipProps(prefs.collapsed ? "ขยายเมนู" : "ย่อเมนู")}>
            {prefs.collapsed ? <PanelLeftOpen className="w-4 h-4 shrink-0" /> : <PanelLeftClose className="w-4 h-4 shrink-0" />}<span className={w.label}>ย่อเมนู</span><span className={cn(w.label, s.kbd, "ml-auto")}>[</span>
          </button>
        </div>
      </aside>
      {tip && <div className={w.tip} role="tooltip" style={{ top: tip.top, left: tip.left }}>{tip.label}</div>}
      <div className={w.main}>
        <header className={w.top}>
          <div className="flex items-center gap-2 min-w-0">
            <button type="button" className={cn(s.btn, s.iconBtn, w.menuBtn)} onClick={() => setMobileOpen(true)} aria-label="เปิดเมนู" aria-expanded={mobileOpen}><Menu className="w-4 h-4" /></button>
            <nav aria-label="breadcrumb" className="flex items-center gap-1 min-w-0 text-sm">
              <Link href={me.href} className={cn("hidden md:inline truncate", s.muted)}>{me.short}</Link>
              <ChevronRight className={cn("hidden md:inline w-3.5 h-3.5", s.muted)} />
              <h1 className="font-bold leading-relaxed line-clamp-2 sm:line-clamp-1">{active?.label ?? me.label}</h1>
            </nav>
          </div>
          <div className="flex items-center gap-1.5">
            {/* .btn sets display, which beats a "hidden" utility, so the wrapper is what hides on phones. */}
            <span className="hidden sm:contents"><button type="button" className={s.btn} onClick={() => setPalette(true)} aria-label="เปิด command palette">
              <Search className="w-4 h-4" /><span className={cn("hidden xl:inline", s.muted)}>ค้นหา / สั่งงาน</span><span className={s.kbd}>Ctrl K</span>
            </button></span>
            {actions}
            <span className="hidden sm:contents"><ThemeMenu theme={theme} onTheme={onTheme} /></span>
            <span className="hidden sm:contents"><button type="button" className={cn(s.btn, s.iconBtn)} onClick={() => setFull((f) => !f)} aria-label="เต็มจอ" title="เต็มจอ (F)">
              {full ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button></span>
          </div>
        </header>
        <main className={w.content} tabIndex={0} aria-label="เนื้อหาหลัก">
          <div key={activeId} className={w.page}>
            {activeId === "overview" && (
              <QuickActions items={paletteItems} chosen={prefs.quick[workspace] ?? []}
                onChange={(next) => update((c) => ({ ...c, quick: { ...c.quick, [workspace]: next } }))} />
            )}
            {children}
          </div>
        </main>
      </div>
      {palette && <Palette items={paletteItems} onClose={() => setPalette(false)} />}
    </div>
  );
}

/** Light / dark / follow the system, as a small segmented control (same choice is shared by both workspaces). */
function ThemeMenu({ theme, onTheme }: { theme: Theme; onTheme: (t: Theme) => void }) {
  const opts: { v: Theme; label: string; icon: typeof Sun }[] = [{ v: "light", label: "สว่าง", icon: Sun }, { v: "dark", label: "มืด", icon: Moon }, { v: "system", label: "ตามระบบ", icon: Monitor }];
  return (
    <div className={cn(s.seg, "!p-0.5")} role="radiogroup" aria-label="ธีม (T)">
      {opts.map((o) => (
        <button key={o.v} type="button" role="radio" aria-checked={theme === o.v} title={`ธีม${o.label}`} aria-label={`ธีม${o.label}`}
          className={cn(s.segItem, "!h-7 !px-1.5 grid place-items-center", theme === o.v && s.segItemActive)} onClick={() => onTheme(o.v)}>
          <o.icon className="w-3.5 h-3.5" />
        </button>
      ))}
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
