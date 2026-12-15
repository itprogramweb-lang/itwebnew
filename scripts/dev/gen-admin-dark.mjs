// Generates src/app/dashboard/admin-dark.css: a dark-theme layer for the existing admin pages, without changing their
// markup, layout, spacing or fonts. It finds the Tailwind colour utilities the admin pages actually use and remaps only
// those, scoped to `html[data-admin-theme="dark"] .admin-shell`. Run: node scripts/dev/gen-admin-dark.mjs
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DIRS = ["src/app/dashboard", "src/components/dashboard", "src/frontend/dashboard"];
const OUT = "src/app/dashboard/admin-dark.css";

const files = [];
const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(tsx?|jsx?)$/.test(n)) files.push(p); } };
DIRS.forEach((d) => walk(join(root, d)));

const PROPS = "bg|text|border|border-[trblxy]|ring|divide|from|to|via|placeholder|outline|fill|stroke|shadow|accent|caret";
const HUES = "white|black|slate|gray|zinc|neutral|stone|orange|brand|amber|red|rose|green|emerald|blue|sky|indigo|violet|purple|yellow|teal|cyan|lime|pink|fuchsia";
const RE = new RegExp(`(?<![\\w-])((?:[a-z-]+:)*)(${PROPS})-(${HUES})(?:-(\\d{2,3}))?(?:\\/(\\d{1,3}))?(?![\\w-])`, "g");
const found = new Map();
for (const f of files) for (const m of readFileSync(f, "utf8").matchAll(RE)) found.set(m[0], m);

// Dark ramps. Neutral surfaces follow the Infrastructure Center tokens; hues use their light shades on dark.
const NEUTRAL = new Set(["slate", "gray", "zinc", "neutral", "stone"]);
const SURF = { white: "#111622", 50: "#151b29", 100: "#1b2232", 200: "#232c3d", 300: "#2f3a50", 400: "#475569", 800: "#1e2638", 900: "#273046", 950: "#0b0f18" };
const TEXT = { 950: "#eef2f8", 900: "#e8ecf3", 800: "#dbe2ec", 700: "#c9d1de", 600: "#aeb8c8", 500: "#929eb2", 400: "#7c889d", 300: "#5f6b80", 200: "#465166", 100: "#2f394c", 50: "#283142" };
const LINE = { 50: "#1f2737", 100: "#222b3c", 200: "#2a3447", 300: "#36425a", 400: "#4b5870", 500: "#5f6b80" };
const HUE = {
  emerald: ["#6ee7b7", "#34d399"], green: ["#86efac", "#4ade80"], rose: ["#fda4af", "#fb7185"], red: ["#fca5a5", "#f87171"], amber: ["#fcd34d", "#fbbf24"],
  yellow: ["#fde047", "#facc15"], orange: ["#fdba74", "#fb923c"], brand: ["#fdba74", "#fb923c"], sky: ["#7dd3fc", "#38bdf8"], blue: ["#93c5fd", "#60a5fa"],
  indigo: ["#a5b4fc", "#818cf8"], violet: ["#c4b5fd", "#a78bfa"], purple: ["#d8b4fe", "#c084fc"], teal: ["#5eead4", "#2dd4bf"], cyan: ["#67e8f9", "#22d3ee"],
  pink: ["#f9a8d4", "#f472b6"], fuchsia: ["#f0abfc", "#e879f9"], lime: ["#bef264", "#a3e635"],
};
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${Math.round(a * 100) / 100})`; };
const withAlpha = (hex, alpha) => (alpha === undefined ? hex : rgba(hex, Number(alpha) / 100));

/** The dark value for one utility, or null to keep the light value (solid accents such as bg-emerald-600 stay). */
function value(prop, hue, shade, alpha) {
  const s = shade ? Number(shade) : hue === "white" ? "white" : hue === "black" ? "black" : 500;
  const neutral = NEUTRAL.has(hue) || hue === "white";
  const kind = prop.startsWith("border") || prop === "divide" || prop === "ring" || prop === "outline" ? "line" : prop;
  if (hue === "black") return null;
  if (kind === "bg" || kind === "from" || kind === "via" || kind === "to") {
    // Translucent dark neutrals are modal/drawer backdrops: they already work on dark.
    if (neutral) { if (alpha !== undefined && s >= 800) return null; const v = SURF[hue === "white" ? "white" : s]; return v ? withAlpha(v, alpha) : null; }
    if (s <= 100) return rgba(HUE[hue][1], alpha ? (0.14 * Number(alpha)) / 100 + 0.04 : s === 50 ? 0.12 : 0.18);
    if (s <= 300) return rgba(HUE[hue][1], 0.28);
    return null;
  }
  if (kind === "text" || kind === "placeholder" || kind === "fill" || kind === "stroke" || kind === "caret") {
    if (hue === "white") return null;
    if (neutral) return withAlpha(TEXT[s] ?? TEXT[500], alpha);
    if (s >= 600) return HUE[hue][0];
    if (s >= 400) return HUE[hue][1];
    return null; // 50-300 text is used on solid accents
  }
  if (kind === "line") {
    if (hue === "white") return withAlpha("#2a3447", alpha);
    if (neutral) return LINE[s] ? withAlpha(LINE[s], alpha) : null;
    if (s <= 300) return rgba(HUE[hue][1], s <= 100 ? 0.22 : 0.34);
    return null;
  }
  if (kind === "shadow") return neutral ? "rgba(0, 0, 0, 0.55)" : null;
  return null;
}

const CSS_PROP = {
  bg: "background-color", text: "color", border: "border-color", "border-t": "border-top-color", "border-b": "border-bottom-color", "border-l": "border-left-color",
  "border-r": "border-right-color", "border-x": "border-left-color", "border-y": "border-top-color", divide: "border-color", ring: "--tw-ring-color", placeholder: "color",
  outline: "outline-color", fill: "fill", stroke: "stroke", accent: "accent-color", caret: "caret-color", from: "--tw-gradient-from", via: "--tw-gradient-via", to: "--tw-gradient-to", shadow: "--tw-shadow-color",
};
const esc = (c) => c.replace(/([:/.\[\]])/g, "\\$1");
const S = 'html[data-admin-theme="dark"] .admin-shell';
const rules = [];
for (const [cls, m] of [...found.entries()].sort()) {
  const [, variants, prop, hue, shade, alpha] = m;
  if (prop === "accent") continue;
  const v = value(prop, hue, shade, alpha);
  if (!v) continue;
  const vs = variants.split(":").filter(Boolean);
  let sel = `${S} .${esc(cls)}`;
  let pseudo = "";
  for (const x of vs) {
    if (x === "hover") pseudo += ":hover";
    else if (x === "focus") pseudo += ":focus";
    else if (x === "focus-within") pseudo += ":focus-within";
    else if (x === "focus-visible") pseudo += ":focus-visible";
    else if (x === "active") pseudo += ":active";
    else if (x === "disabled") pseudo += ":disabled";
    else if (x === "group-hover") sel = `${S} .group:hover .${esc(cls)}`;
    else if (x === "file") pseudo += "::file-selector-button";
    else if (x === "placeholder") pseudo += "::placeholder";
    else { sel = null; break; }
  }
  if (!sel) continue;
  if (prop === "placeholder") pseudo += "::placeholder";
  if (prop === "divide") { rules.push(`${sel}${pseudo} > :not([hidden]) ~ :not([hidden]) { border-color: ${v}; }`); continue; }
  const p = CSS_PROP[prop];
  const extra = prop === "border-x" ? ` border-right-color: ${v};` : prop === "border-y" ? ` border-bottom-color: ${v};` : prop === "from" ? ` --tw-gradient-to: transparent;` : "";
  rules.push(`${sel}${pseudo} { ${p}: ${v};${extra} }`);
}

// Light text on surfaces that are dark in both themes (previews of the dark site navbar, tooltips): keep the light value.
const SLATE = { 50: "#f8fafc", 100: "#f1f5f9", 200: "#e2e8f0", 300: "#cbd5e1", 400: "#94a3b8" };
const DARK_SURFACES = [...found.keys()].filter((c) => /^bg-(slate|gray|zinc|neutral|stone)-(800|900|950)$/.test(c) || c === "bg-black");
if (DARK_SURFACES.length) {
  const within = DARK_SURFACES.map((c) => "." + esc(c)).join(", ");
  for (const [cls, m] of found) {
    const [, variants, prop, hue, shade] = m;
    if (variants || prop !== "text" || !NEUTRAL.has(hue) || !SLATE[shade]) continue;
    rules.push(`${S} :is(${within}) .${esc(cls)} { color: ${SLATE[shade]}; }`);
  }
}

const header = `/* GENERATED by scripts/dev/gen-admin-dark.mjs — do not edit by hand.
 * Dark theme for the existing admin pages: only colours change (no layout, spacing, font or markup change).
 * Scope: html[data-admin-theme="dark"] .admin-shell (the two infrastructure workspaces keep their own tokens). */
html[data-admin-theme="dark"] { color-scheme: dark; background: #0a0d14; }
${S} { color-scheme: dark; background-color: #0a0d14 !important; color: #dbe2ec; }
${S} input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([class*="bg-"]),
${S} select:not([class*="bg-"]), ${S} textarea:not([class*="bg-"]) { background-color: #111622; color: #e8ecf3; }
${S} input, ${S} select, ${S} textarea { color: #e8ecf3; }
${S} option { background-color: #111622; color: #e8ecf3; }
${S} .shadow-soft, ${S} .shadow-sm, ${S} .shadow, ${S} .shadow-md, ${S} .shadow-lg, ${S} .shadow-xl { --tw-shadow-color: rgba(0, 0, 0, 0.5); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.45), 0 10px 30px -14px rgba(0, 0, 0, 0.7); }
${S} .bg-brand-gradient-soft { background-image: linear-gradient(135deg, rgba(251, 146, 60, 0.16) 0%, rgba(251, 146, 60, 0.08) 100%); }
${S} hr { border-color: #2a3447; }
${S} img { color-scheme: normal; }
/* Rich text (news editor and previews) uses @apply colours inside its own classes. */
${S} .news-body, ${S} .rich-editor-body { color: #dbe2ec; }
${S} .news-body h1, ${S} .news-body h2, ${S} .news-body h3, ${S} .news-body h4, ${S} .news-body strong, ${S} .news-body b { color: #eef2f8; }
${S} .news-body p, ${S} .news-body ul, ${S} .news-body ol { color: #c9d1de; }
${S} .news-body blockquote { color: #aeb8c8; background-color: #151b29; }
${S} .news-body figcaption { color: #929eb2; }
${S} .news-body hr { border-color: #2a3447; }
${S} .news-body a { color: #fb923c; }
${S} .rich-editor-body:empty::before { color: #7c889d; }
${S} ::-webkit-scrollbar-thumb { background-color: #2f3a50; }
`;
writeFileSync(join(root, OUT), header + rules.join("\n") + "\n");
console.log(`${OUT}: ${rules.length} rules from ${found.size} utilities in ${files.length} files`);
