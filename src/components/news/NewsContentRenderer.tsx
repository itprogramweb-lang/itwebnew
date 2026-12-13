import { sanitizeRichHtml } from "@/lib/sanitizeHtml";

type Props = {
  html?: string | null;
  emptyText?: string;
};

export default function NewsContentRenderer({
  html,
  emptyText = "ยังไม่มีเนื้อหาในข่าวนี้",
}: Props) {
  const safeHtml = html ? sanitizeRichHtml(html) : "";
  if (!safeHtml.trim()) {
    return <p className="py-12 text-center text-slate-500">{emptyText}</p>;
  }
  return (
    <div
      className="news-body"
      dangerouslySetInnerHTML={{ __html: safeHtml }}
    />
  );
}
