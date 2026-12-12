// Allowlist sanitizer for rich-text content written in the dashboard editor (and LINE/AI drafts).
// No DOM and no imports, so the same code runs on the server, in the browser and under `node --test`.
// Safe by construction: every tag in the output is rebuilt from the allowlist, every attribute value is decoded,
// validated and re-escaped, and all other "<" / ">" are escaped as text.

const ALLOWED_TAGS = new Set([
  "p", "br", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "u", "s", "strike", "del", "ins", "mark",
  "small", "sub", "sup", "ul", "ol", "li", "blockquote", "a", "img", "figure", "figcaption", "div", "span", "section",
  "article", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "colgroup", "col", "hr", "font", "pre",
  "code", "iframe",
]);
const VOID_TAGS = new Set(["br", "img", "hr", "col"]);
/** Elements whose content is removed together with the tag. */
const DROP_CONTENT = new Set(["script", "style", "noscript", "template", "textarea", "title", "xmp", "plaintext",
  "noembed", "noframes", "object", "embed", "applet", "svg", "math", "select", "head"]);

const GLOBAL_ATTRS = new Set(["class", "style", "title", "dir", "lang", "align", "contenteditable"]);
const TAG_ATTRS: Record<string, string[]> = {
  a: ["href", "target", "rel"],
  img: ["src", "alt", "width", "height", "loading"],
  td: ["colspan", "rowspan", "width", "height", "valign"],
  th: ["colspan", "rowspan", "width", "height", "valign", "scope"],
  table: ["width", "border", "cellpadding", "cellspacing"],
  col: ["span", "width"],
  colgroup: ["span"],
  ol: ["start", "type"],
  font: ["color", "size", "face"],
  iframe: ["src", "width", "height", "allow", "allowfullscreen", "loading", "frameborder"],
};

const STYLE_PROPS = /^(width|max-width|min-width|height|max-height|min-height|margin(-(top|right|bottom|left))?|padding(-(top|right|bottom|left))?|text-align|vertical-align|text-indent|text-decoration(-line)?|color|background|background-color|font-(size|weight|style|family)|line-height|letter-spacing|white-space|word-break|display|float|clear|overflow(-[xy])?|border(-(top|right|bottom|left|radius|color|width|style|collapse|spacing))?|object-fit|object-position|transform|transform-origin|box-shadow|aspect-ratio|list-style(-type)?)$/i;

const EMBED_HOSTS = new Set(["www.youtube.com", "youtube.com", "www.youtube-nocookie.com", "www.google.com", "maps.google.com", "drive.google.com", "docs.google.com"]);

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(value: string): string {
  return value.replace(/&(#[xX]?[0-9a-fA-F]+|[a-zA-Z]+);?/g, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    // Unknown names stay literal; they are re-escaped below, so the browser never decodes them either.
    return NAMED[body] ?? whole;
  });
}

const escapeAttr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeText = (value: string) => value.replace(/</g, "&lt;").replace(/>/g, "&gt;");

function safeUrl(value: string, kind: "link" | "image" | "embed"): boolean {
  // Browsers ignore control characters and whitespace inside a scheme.
  const compact = value.replace(/[\u0000- \u007f-\u009f]/g, "");
  if (!compact) return false;
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(compact)?.[1]?.toLowerCase();
  if (kind === "embed") {
    if (scheme !== "https") return false;
    try {
      return EMBED_HOSTS.has(new URL(compact).hostname);
    } catch {
      return false;
    }
  }
  if (!scheme) return true;
  if (scheme === "http" || scheme === "https") return true;
  if (kind === "link") return scheme === "mailto" || scheme === "tel";
  return /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(compact);
}

function safeStyle(value: string): string {
  return value
    .split(";")
    .map((decl) => {
      const colon = decl.indexOf(":");
      if (colon < 1) return "";
      const prop = decl.slice(0, colon).trim().toLowerCase();
      const val = decl.slice(colon + 1).trim();
      if (!STYLE_PROPS.test(prop) || !val) return "";
      if (/[\\<>@{}]|\/\*|url\s*\(|expression|javascript:|image-set|var\s*\(/i.test(val)) return "";
      return `${prop}:${val}`;
    })
    .filter(Boolean)
    .join(";");
}

/** Index just past the ">" that ends the tag starting at `from`, honouring quoted attribute values; -1 if unterminated. */
function tagEnd(html: string, from: number): number {
  let quote = "";
  let afterEquals = false;
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === ">") return i + 1;
    else if (c === "=") afterEquals = true;
    else if (afterEquals && (c === '"' || c === "'")) { quote = c; afterEquals = false; }
    else if (!/\s/.test(c)) afterEquals = false;
  }
  return -1;
}

function buildAttributes(tag: string, source: string): string {
  const allowed = TAG_ATTRS[tag] ?? [];
  const out: string[] = [];
  const seen = new Set<string>();
  const rx = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (let m = rx.exec(source); m; m = rx.exec(source)) {
    const name = m[1].toLowerCase();
    const isData = /^data-[a-z0-9-]{1,40}$/.test(name);
    if (seen.has(name) || (!isData && !GLOBAL_ATTRS.has(name) && !allowed.includes(name))) continue;
    seen.add(name);
    let value = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
    if (name === "href" && !safeUrl(value, "link")) continue;
    if (name === "src" && !safeUrl(value, tag === "iframe" ? "embed" : "image")) continue;
    if (name === "style") { value = safeStyle(value); if (!value) continue; }
    if (name === "rel" || (name === "target" && value !== "_blank")) continue;
    out.push(m[2] === undefined && m[3] === undefined && m[4] === undefined ? name : `${name}="${escapeAttr(value)}"`);
  }
  if (tag === "a" && seen.has("target")) out.push('rel="noopener noreferrer"');
  return out.length ? " " + out.join(" ") : "";
}

export function sanitizeRichHtml(input: string): string {
  const html = String(input ?? "").replace(/\u0000/g, "");
  let out = "";
  const open: string[] = [];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) { out += escapeText(html.slice(i)); break; }
    out += escapeText(html.slice(i, lt));
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    const head = /^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)/.exec(html.slice(lt, lt + 64));
    if (!head) {
      if (html[lt + 1] === "!" || html[lt + 1] === "?") {
        const end = html.indexOf(">", lt + 1);
        i = end === -1 ? html.length : end + 1;
      } else { out += "&lt;"; i = lt + 1; }
      continue;
    }
    const closing = head[1] === "/";
    const tag = head[2].toLowerCase();
    const end = tagEnd(html, lt + head[0].length);
    if (end === -1) break; // an unterminated tag swallows the rest, as it does in a browser
    i = end;
    if (DROP_CONTENT.has(tag)) {
      if (!closing && html[end - 2] !== "/") {
        const close = new RegExp(`</${tag}(?=[\\s/>])[^>]*>`, "ig");
        close.lastIndex = end;
        const found = close.exec(html);
        i = found ? close.lastIndex : html.length;
      }
      continue;
    }
    if (!ALLOWED_TAGS.has(tag)) continue;
    if (closing) {
      const at = open.lastIndexOf(tag);
      if (at === -1) continue; // a stray closer must not close the surrounding page layout
      while (open.length > at) out += `</${open.pop()}>`;
      continue;
    }
    const attrs = buildAttributes(tag, html.slice(lt + head[0].length, end - 1));
    if (tag === "iframe") {
      if (attrs.includes(' src="')) out += `<iframe${attrs}></iframe>`;
      const close = /<\/iframe\s*>/ig;
      close.lastIndex = end;
      if (close.exec(html)) i = close.lastIndex;
      continue;
    }
    out += `<${tag}${attrs}>`;
    if (!VOID_TAGS.has(tag)) open.push(tag);
  }
  while (open.length) out += `</${open.pop()}>`;
  return out;
}
