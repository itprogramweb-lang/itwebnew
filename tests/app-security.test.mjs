// Rich-text sanitizer and public-endpoint guards (run: node --test tests/*.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sanitizeRichHtml as s } from "../src/lib/sanitizeHtml.ts";
import { allow, allowRequest, clientKey, isImageContent, isOwnComplaintAttachment } from "../src/lib/publicGuard.ts";

const ATTACKS = [
  "<script>alert(1)</script>", "<svg/onload=alert(1)>", "<img src=x onerror=alert(1)>", "<img/src=x/onerror=alert(1)>",
  "<a href=javascript:alert(1)>x</a>", '<a href="  JaVaScRiPt:alert(1)">x</a>', '<a href="java&#x09;script:alert(1)">x</a>',
  '<a href="&#106;avascript:alert(1)">x</a>', '<a href="javascript&colon;alert(1)">x</a>', '<img src="data:text/html,<script>alert(1)</script>">',
  '<iframe src="https://evil.example/x"></iframe>', '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
  '<div style="background:url(javascript:alert(1))">x</div>', '<form action="https://evil.example"><input name=password></form>',
  '<meta http-equiv="refresh" content="0;url=//evil.example">', "<base href='//evil.example/'>", "<<img src=x onerror=alert(1)>>",
  "<scr<script></script>ipt>alert(1)</scr", '<math><mtext><img src=x onerror=alert(1)></mtext></math>',
  '<p title="a>b" onclick="alert(1)">x</p>', "<!--<img src=x onerror=alert(1)>-->", "<object data='//evil.example'></object>",
  '<a xlink:href="javascript:alert(1)">x</a>', "<img src=x onerror=alert(1)//",
];

test("no attack string survives as executable markup", () => {
  for (const attack of ATTACKS) {
    const out = s(attack);
    for (const tag of out.match(/<[^>]*>/g) ?? []) {
      assert.doesNotMatch(tag, /^<\/?(script|svg|math|form|input|meta|base|object|embed)\b/i, attack);
      assert.doesNotMatch(tag, /[\s/]on[a-z]+=|srcdoc|=\s*"\s*javascript:|data:text/i, `${attack} -> ${out}`);
    }
    assert.doesNotMatch(out, /url\(/i, attack);
    assert.doesNotMatch(out, /href="[^"]*&(?!amp;|lt;|gt;|quot;)/, attack);
  }
});

test("content written by the editor is preserved", () => {
  const editor = '<h2 style="text-align:center">หัวข้อ</h2><p><strong>หนา</strong> <em>เอียง</em> <u>ขีด</u> <span style="color:rgb(255, 0, 0);background-color:#ff0">สี</span></p>' +
    '<figure style="width:80%;max-width:100%;margin:20px auto" contenteditable="false"><div style="width:100%;overflow:hidden;border-radius:16px">' +
    '<img src="https://203.158.101.98/storage/v1/object/public/site-media/a.webp" alt="รูป" style="width:100%;height:auto;display:block;object-fit:cover;object-position:50% 50%;transform:scale(1.2);transform-origin:50% 50%;box-shadow:none"></div><figcaption></figcaption></figure>' +
    '<div class="news-table-scroll" contenteditable="false"><table style="width:100%"><tbody><tr><th>ก</th><td colspan="2">ข</td></tr></tbody></table></div><ul><li>a</li></ul>';
  assert.equal(s(editor), editor);
  assert.equal(s("<p><br></p>"), "<p><br></p>");
  assert.equal(s('<a href="https://example.com/?a=1&b=2" target="_blank">x</a>'),
    '<a href="https://example.com/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">x</a>');
  assert.match(s('<iframe src="https://www.youtube.com/embed/abc" allowfullscreen></iframe>'), /youtube\.com\/embed\/abc/);
});

test("output is balanced and idempotent", () => {
  assert.equal(s("</div></div><p>a<strong>b"), "<p>a<strong>b</strong></p>");
  assert.equal(s("a < b > c &amp; d"), "a &lt; b &gt; c &amp; d");
  for (const attack of ATTACKS) assert.equal(s(s(attack)), s(attack), attack);
});

test("a very large or hostile input finishes quickly", () => {
  const started = Date.now();
  s("<a " + " x".repeat(50_000)); s("<".repeat(50_000)); s('<p a="'.repeat(20_000)); s("<script".repeat(20_000));
  assert.ok(Date.now() - started < 3000);
});

test("every public place that renders stored HTML uses the sanitizer", () => {
  for (const file of ["components/news/NewsContentRenderer.tsx", "frontend/public/programs/BachelorProgramPage.tsx",
    "frontend/public/programs/MasterProgramPage.tsx", "components/dashboard/RichTextEditor.tsx", "frontend/dashboard/programs/ProgramsDashboard.tsx"]) {
    assert.match(readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8"), /sanitizeRichHtml\(/, file);
  }
});

test("rate limit counts per window and per address", () => {
  for (let i = 0; i < 3; i++) assert.equal(allow("t:a", 3, 1000, 100 + i), true);
  assert.equal(allow("t:a", 3, 1000, 104), false);
  assert.equal(allow("t:a", 3, 1000, 2000), true);
  const from = (ip) => ({ get: (n) => (n === "x-forwarded-for" ? ip : null) });
  assert.equal(clientKey(from("6.6.6.6, 10.0.0.9")), "10.0.0.9", "a client-supplied first entry is ignored");
  for (let i = 0; i < 2; i++) assert.equal(allowRequest("r", from("10.0.0.9"), 2, 1000), true);
  assert.equal(allowRequest("r", from("10.0.0.9"), 2, 1000), false);
  assert.equal(allowRequest("r", from("10.0.0.10"), 2, 1000), true);
});

test("uploads and complaint attachments are checked by content and origin", () => {
  assert.equal(isImageContent(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg"), true);
  assert.equal(isImageContent(new TextEncoder().encode("<html>"), "image/png"), false);
  const origins = ["https://203.158.101.98", undefined];
  const ok = "https://203.158.101.98/storage/v1/object/public/site-media/uploads/complaints/attachments/2026/12/a.png";
  assert.equal(isOwnComplaintAttachment(ok, origins), true);
  for (const bad of ["https://evil.example/storage/v1/object/public/x/uploads/complaints/attachments/a.png", "javascript:alert(1)",
    "https://203.158.101.98/dashboard", ok.replace("/attachments/", "/attachments/../../news/")]) {
    assert.equal(isOwnComplaintAttachment(bad, origins), false, bad);
  }
});
