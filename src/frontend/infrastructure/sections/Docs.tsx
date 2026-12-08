"use client";
import { useState, type ReactNode } from "react";
import { BookOpen, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { useInfra } from "../context";
import { Card, CopyButton, Empty, ErrorBox, LoadingCards, PageHeader } from "../ui";

type List = { items: { id: string; title: string }[] };
type Doc = List & { id: string; markdown: string };

/** Minimal, safe Markdown → React (no HTML injection): headings, lists, code, bold, inline code, links to http(s) only. */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\((?:https?:\/\/|\/)[^)\s]+\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("`")) out.push(<code key={`${key}-${i++}`}>{t.slice(1, -1)}</code>);
    else if (t.startsWith("**")) out.push(<strong key={`${key}-${i++}`}>{t.slice(2, -2)}</strong>);
    else {
      const mm = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(t)!;
      out.push(<a key={`${key}-${i++}`} href={mm[2]} target={mm[2].startsWith("/") ? undefined : "_blank"} rel="noreferrer noopener">{mm[1]}</a>);
    }
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function renderMarkdown(md: string): ReactNode[] {
  const lines = md.split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) buf.push(lines[i++]);
      i++;
      const code = buf.join("\n");
      out.push(<div key={k++} className="relative"><pre>{code}</pre><div className="absolute top-1.5 right-1.5"><CopyButton value={code} label="คำสั่ง" /></div></div>);
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      const lvl = h[1].length;
      const content = inline(h[2], `h${k}`);
      out.push(lvl === 1 ? <h1 key={k++}>{content}</h1> : lvl === 2 ? <h2 key={k++}>{content}</h2> : <h3 key={k++}>{content}</h3>);
      i++;
      continue;
    }
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && (ordered ? /^\s*\d+\.\s+/ : /^\s*[-*]\s+/).test(lines[i])) {
        items.push(lines[i].replace(ordered ? /^\s*\d+\.\s+/ : /^\s*[-*]\s+/, ""));
        i++;
      }
      const lis = items.map((t, j) => <li key={j}>{inline(t, `l${k}-${j}`)}</li>);
      out.push(ordered ? <ol key={k++}>{lis}</ol> : <ul key={k++}>{lis}</ul>);
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|```|\s*[-*]\s+|\s*\d+\.\s+)/.test(lines[i])) para.push(lines[i++]);
    out.push(<p key={k++}>{inline(para.join(" "), `p${k}`)}</p>);
  }
  return out;
}

export default function Docs() {
  const list = useInfra<List>("docs", undefined, { interval: null });
  const [sel, setSel] = useState("01-start");
  const [q, setQ] = useState("");
  const doc = useInfra<Doc>("docs", { id: sel }, { interval: null });
  if (list.error && !list.data) return <ErrorBox message={list.error} onRetry={list.refresh} />;
  if (!list.data) return <LoadingCards n={3} />;
  const items = list.data.items.filter((d) => d.title.toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <PageHeader title="คู่มือผู้ดูแล" subtitle="ขั้นตอนปฏิบัติสำหรับผู้ดูแลระบบ (ภาษาไทย) — ข้อมูลลับไม่อยู่ในคู่มือนี้" />
      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <Card className="lg:sticky lg:top-4 self-start">
          <div className="relative mb-3">
            <Search className={cn("w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2", s.muted)} />
            <input className={cn(s.input, "!pl-9")} value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาหัวข้อ" aria-label="ค้นหาหัวข้อคู่มือ" />
          </div>
          <nav aria-label="หัวข้อคู่มือ">
            <ul className="space-y-0.5">
              {items.map((d) => (
                <li key={d.id}>
                  <button type="button" onClick={() => setSel(d.id)} aria-current={sel === d.id ? "page" : undefined}
                    className={cn("w-full text-left text-sm rounded-lg px-3 py-2 transition-colors", sel === d.id ? s.surface3 : "hover:opacity-80")}
                    style={sel === d.id ? { color: "var(--ic-accent-2)", fontWeight: 600 } : undefined}>
                    {d.title}
                  </button>
                </li>
              ))}
            </ul>
            {items.length === 0 && <Empty title="ไม่พบหัวข้อ" />}
          </nav>
        </Card>
        <Card icon={<BookOpen className="w-4 h-4" />}>
          {doc.error && !doc.data ? <ErrorBox message={doc.error} onRetry={doc.refresh} /> : !doc.data || doc.data.id !== sel ? (
            <div className="space-y-3"><div className={cn(s.skeleton, "h-6 w-1/2")} /><div className={cn(s.skeleton, "h-4")} /><div className={cn(s.skeleton, "h-4 w-5/6")} /></div>
          ) : (
            <article className={s.prose}>{renderMarkdown(doc.data.markdown)}</article>
          )}
        </Card>
      </div>
    </div>
  );
}
