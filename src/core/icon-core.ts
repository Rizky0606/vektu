// Inti murni Glyffa (M1+M2): IconNode, sanitizer allowlist,
// normalisasi, token tema light/dark + cek kontras, linter L001–L015,
// serialisasi kanonik, codegen paket
// (react/vue/angular/svelte/web-components/static/iconify), diff/semver/changelog, dan ZIP store.
// Tanpa I/O: dipakai bersama oleh server actions dan UI agar pipeline yang
// sama persis berjalan di pratinjau maupun saat simpan/build.
// Acuan: ICON_FORMAT_SPEC.md dan PACKAGE_GENERATION.md (dokumen v3).

export type AttrValue = string | number;
export type IconNode = [string, Record<string, AttrValue>, IconNode[]?];
export type IconStyle = "stroke" | "fill" | "multicolor";
export type Target =
  | "react" | "vue" | "angular" | "svelte" | "web-components" | "static" | "iconify";

export interface IconMeta {
  tags: string[];
  categories: string[];
  aliases: string[];
  license: string;
  source: string;
  author: string;
  deprecated: string | null;
}

export interface IconCore {
  name: string;
  style: IconStyle;
  viewBox: string;
  node: IconNode[];
  metadata: IconMeta;
}

export interface CollectionCfg {
  grid: number;
  style: IconStyle;
  strokeWidth: number;
  linecap: string;
  linejoin: string;
  padding: number;
  precision: number;
  budgetBytes: number;
}

export interface LintIssue {
  id: string;
  severity: "error" | "warning";
  message: string;
  autofix: boolean;
}

export const GENERATOR_VERSION = "1.2.0";
export const NAME_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
export const MAX_SVG_BYTES = 256 * 1024;
export const MAX_NODES = 512;
export const MAX_DEPTH = 12;
export const MAX_PATH_LEN = 20000;

export function emptyMeta(partial?: Partial<IconMeta>): IconMeta {
  return {
    tags: partial?.tags ?? [],
    categories: partial?.categories ?? [],
    aliases: partial?.aliases ?? [],
    license: partial?.license ?? "unknown",
    source: partial?.source ?? "",
    author: partial?.author ?? "",
    deprecated: partial?.deprecated ?? null,
  };
}

// ---------- util dasar ----------

export function fmtNum(n: number, precision = 3): string {
  const r = Number(n.toFixed(precision));
  return Object.is(r, -0) ? "0" : String(r);
}

export function roundNum(n: number, precision = 3): number {
  const r = Number(n.toFixed(precision));
  return Object.is(r, -0) ? 0 : r;
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return typeof value === "number" ? fmtNum(value, 6) : JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(rec[k])}`).join(",")}}`;
}

export function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function normalizeKebab(raw: string): string {
  return raw
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-+/g, "-")
    .slice(0, 64)
    .replace(/-+$/g, "");
}

export function pascalCase(name: string): string {
  return name
    .split("-")
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join("");
}

const RESERVED = new Set(
  "break case catch class const continue debugger default delete do else export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static enum await implements package protected interface private public abstract boolean byte char double final float goto int long native short synchronized transient volatile arguments eval".split(
    " ",
  ),
);

export function componentName(iconName: string, prefix: string, suffix: string): string {
  let base = pascalCase(iconName);
  if (prefix) base = pascalCase(normalizeKebab(prefix)) + base;
  if (suffix) base = base + pascalCase(normalizeKebab(suffix));
  if (!base || RESERVED.has(base.toLowerCase()) || /^[0-9]/.test(base)) base = `Icon${base}`;
  return base;
}

export function validateNpmName(name: string, scope: string): string | null {
  const part = /^[a-z0-9][a-z0-9._-]*$/;
  if (!name || name.length > 214) return "Nama paket wajib diisi (maks 214 karakter).";
  if (!part.test(name)) return "Nama paket hanya boleh huruf kecil, angka, titik, garis bawah, dan tanda hubung.";
  if (scope) {
    const s = scope.replace(/^@/, "");
    if (!part.test(s)) return "Scope hanya boleh huruf kecil, angka, titik, garis bawah, dan tanda hubung.";
  }
  return null;
}

export function fullPackageName(name: string, scope: string): string {
  const s = scope.replace(/^@/, "").trim();
  return s ? `@${s}/${name}` : name;
}

export function targetPackageName(name: string, scope: string, target: Target): string {
  const base = name.endsWith(`-${target}`) ? name : `${name}-${target}`;
  return fullPackageName(base, scope);
}

// ---------- sha256 murni (deterministik di server & browser) ----------

const SHA_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const padded = new Uint8Array((((bytes.length + 9 + 63) >> 6) << 6));
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 4, bitLen >>> 0);
  view.setUint32(padded.length - 8, Math.floor(bitLen / 2 ** 32));
  let h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => ((x >>> n) | (x << (32 - n))) >>> 0;
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15] ?? 0, b = w[i - 2] ?? 0;
      const s0 = (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) >>> 0;
      const s1 = (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10)) >>> 0;
      w[i] = (((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0);
    }
    let [a, b, c, d, e, f, g, hh] = h as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const s1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (hh + s1 + ch + (SHA_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const s0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (s0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h = h.map((v, i) => (v + ([a, b, c, d, e, f, g, hh][i] ?? 0)) >>> 0);
  }
  return h.map((v) => v.toString(16).padStart(8, "0")).join("");
}

export function canonicalHash(core: Pick<IconCore, "style" | "viewBox" | "node">): string {
  return sha256Hex(stableStringify({ style: core.style, viewBox: core.viewBox, node: core.node }));
}

// ---------- parser XML kecil + sanitizer allowlist ----------

interface XmlEl {
  tag: string;
  attrs: Record<string, string>;
  children: (XmlEl | string)[];
}

const BASE_ELEMENTS = new Set(["g", "path", "circle", "ellipse", "line", "polyline", "polygon", "rect"]);
const MULTI_ELEMENTS = new Set(["defs", "linearGradient", "radialGradient", "stop", "clipPath"]);
const GEOMETRY_ATTRS = new Set([
  "d", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "width", "height", "points",
]);
const PRESENTATION_ATTRS = new Set([
  "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit",
  "stroke-dasharray", "stroke-dashoffset", "opacity", "fill-opacity", "stroke-opacity",
  "fill-rule", "clip-rule",
]);
const REF_ATTRS = new Set([
  "id", "clip-path", "offset", "stop-color", "stop-opacity", "gradientUnits", "gradientTransform", "fx", "fy",
]);
const NUMERIC_ATTRS = new Set([
  "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "width", "height",
  "stroke-width", "stroke-miterlimit", "stroke-dashoffset", "opacity", "fill-opacity",
  "stroke-opacity", "stop-opacity", "fx", "fy",
]);
const COLOR_ATTRS = new Set(["fill", "stroke", "stop-color"]);

/**
 * Validasi struktur IconNode terhadap allowlist sanitizer yang sama.
 * Dipakai saat restore backup (file pengguna = input tidak tepercaya)
 * sebelum node disimpan/dirender.
 */
export function isAllowlistedNodeTree(
  node: unknown,
  depth = 0,
  budget: { count: number } = { count: 0 },
): node is IconNode[] {
  if (depth > MAX_DEPTH || !Array.isArray(node) || node.length > MAX_NODES) return false;
  for (const item of node) {
    // Anggaran node total membatasi rekursi rantai <g> yang sangat panjang;
    // <g> sendiri tidak menghabiskan kedalaman (digabung flattenGroups).
    budget.count++;
    if (budget.count > MAX_NODES) return false;
    if (!Array.isArray(item) || item.length < 2 || item.length > 3) return false;
    const [tag, attrs, kids] = item as [unknown, unknown, unknown];
    if (typeof tag !== "string" || (!BASE_ELEMENTS.has(tag) && !MULTI_ELEMENTS.has(tag))) return false;
    if (!attrs || typeof attrs !== "object" || Array.isArray(attrs)) return false;
    for (const [k, v] of Object.entries(attrs as Record<string, unknown>)) {
      const allowed =
        GEOMETRY_ATTRS.has(k) || PRESENTATION_ATTRS.has(k) || REF_ATTRS.has(k) || k === "transform";
      if (!allowed) return false;
      if (typeof v !== "string" && typeof v !== "number") return false;
      if (typeof v === "string" && /javascript:|data:|<|>/i.test(v)) return false;
    }
    if (kids !== undefined && !isAllowlistedNodeTree(kids, tag === "g" ? depth : depth + 1, budget)) return false;
  }
  return true;
}

function decodeEntities(s: string, errors: string[]): string {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const n = parseInt(body.slice(2), 16);
      return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    }
    if (body.startsWith("#")) {
      const n = parseInt(body.slice(1), 10);
      return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    }
    const map: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    const v = map[body];
    if (v === undefined) {
      errors.push(`Entity tidak dikenal ditolak: &${body};`);
      return "";
    }
    return v;
  });
}

interface ParseResult {
  root: XmlEl | null;
  removed: string[];
  errors: string[];
}

function parseXml(svg: string): ParseResult {
  const removed: string[] = [];
  const errors: string[] = [];
  if (/<!DOCTYPE/i.test(svg) || /<!ENTITY/i.test(svg)) {
    errors.push("DOCTYPE/entity ditolak (anti-XXE).");
    return { root: null, removed, errors };
  }
  let s = svg.replace(/<!--[\s\S]*?-->/g, () => {
    removed.push("komentar");
    return "";
  });
  s = s.replace(/<\?[\s\S]*?\?>/g, () => {
    removed.push("processing instruction");
    return "";
  });
  if (/<!\[CDATA\[/i.test(s)) {
    errors.push("CDATA ditolak.");
    return { root: null, removed, errors };
  }
  const stack: XmlEl[] = [];
  let root: XmlEl | null = null;
  let i = 0;
  const pushChild = (child: XmlEl | string) => {
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(child);
    else if (typeof child !== "string") {
      if (root) errors.push("Lebih dari satu elemen root.");
      else root = child;
    } else if (child.trim()) {
      errors.push("Teks di luar elemen root.");
    }
  };
  while (i < s.length) {
    const lt = s.indexOf("<", i);
    if (lt === -1) {
      const text = decodeEntities(s.slice(i), errors);
      if (text.trim()) pushChild(text);
      break;
    }
    if (lt > i) {
      const text = decodeEntities(s.slice(i, lt), errors);
      if (text.trim()) pushChild(text);
    }
    const gt = s.indexOf(">", lt);
    if (gt === -1) {
      errors.push("Tag tidak tertutup.");
      break;
    }
    const raw = s.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (!raw) {
      errors.push("Tag kosong.");
      continue;
    }
    if (raw.startsWith("/")) {
      const tag = raw.slice(1).trim();
      const open = stack.pop();
      if (!open || open.tag !== tag) errors.push(`Tag penutup tidak cocok: </${tag}>.`);
      continue;
    }
    const selfClose = raw.endsWith("/");
    const body = selfClose ? raw.slice(0, -1).trim() : raw;
    const nameMatch = /^([A-Za-z][\w:.-]*)/.exec(body);
    if (!nameMatch?.[1]) {
      errors.push(`Tag tidak valid: <${raw.slice(0, 40)}>.`);
      continue;
    }
    const tag = nameMatch[1];
    const attrSrc = body.slice(tag.length);
    const attrs: Record<string, string> = {};
    const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*("[^"]*"|'[^']*')/g;
    let m: RegExpExecArray | null;
    let consumed = "";
    while ((m = attrRe.exec(attrSrc)) !== null) {
      const key = m[1] ?? "";
      const val = (m[2] ?? "").slice(1, -1);
      if (key in attrs) errors.push(`Atribut ganda: ${key}.`);
      attrs[key] = decodeEntities(val, errors);
      consumed += m[0];
    }
    const leftover = attrSrc.replace(attrRe, "").trim();
    if (leftover) errors.push(`Atribut tidak valid pada <${tag}>: ${leftover.slice(0, 40)}`);
    void consumed;
    const el: XmlEl = { tag, attrs, children: [] };
    pushChild(el);
    if (!selfClose) stack.push(el);
  }
  if (stack.length) errors.push(`Tag belum tertutup: <${stack[stack.length - 1]?.tag}>.`);
  if (!root) errors.push("Tidak ada elemen root <svg>.");
  else if ((root as XmlEl).tag !== "svg") errors.push(`Root harus <svg>, bukan <${(root as XmlEl).tag}>.`);
  return { root, removed, errors };
}

const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

export function validColor(v: string): boolean {
  const t = v.trim();
  if (t === "none" || t === "currentColor") return true;
  if (/^#[0-9a-fA-F]{3,8}$/.test(t) && [4, 5, 7, 9].includes(t.length)) return true;
  if (/^rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+\s*)?\)$/.test(t)) return true;
  if (/^hsla?\(\s*[\d.]+\s*,\s*[\d.]+%\s*,\s*[\d.]+%\s*(,\s*[\d.]+\s*)?\)$/.test(t)) return true;
  if (/^url\(#[A-Za-z][\w-]*\)$/.test(t)) return true;
  return false;
}

const PATH_ARG_COUNTS: Record<string, number> = {
  M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0,
};

export function validatePath(d: string): string | null {
  if (d.length > MAX_PATH_LEN) return `Path d terlalu panjang (>${MAX_PATH_LEN}).`;
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/g) ?? [];
  const joined = tokens.join("");
  if (joined.replace(/[\s,]/g, "") !== d.replace(/[\s,]/g, "")) {
    return "Path d mengandung karakter tidak dikenal.";
  }
  let cmd: string | null = null;
  let count = 0;
  const checkCount = (): string | null => {
    if (!cmd) return count > 0 ? "Path d diawali angka tanpa perintah." : null;
    const need = PATH_ARG_COUNTS[cmd.toUpperCase()] ?? 0;
    if (need === 0) return count > 0 ? `Perintah ${cmd} tidak menerima argumen.` : null;
    if (count === 0 || count % need !== 0) return `Jumlah argumen perintah ${cmd} tidak benar.`;
    return null;
  };
  for (const tok of tokens) {
    if (/^[A-Za-z]$/.test(tok)) {
      const err = checkCount();
      if (err) return err;
      cmd = tok;
      count = 0;
    } else {
      if (!cmd) return "Path d diawali angka tanpa perintah.";
      count++;
    }
  }
  const err = checkCount();
  if (err) return err;
  if (!tokens.length) return "Path d kosong.";
  return null;
}

function roundNumbersInString(s: string, precision: number): string {
  return s.replace(/[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/g, (n) => fmtNum(parseFloat(n), precision));
}

function validTransform(v: string): boolean {
  const re = /(translate|scale|rotate|matrix|skewX|skewY)\s*\(([^)]*)\)/g;
  let m: RegExpExecArray | null;
  let rest = v;
  let found = false;
  while ((m = re.exec(v)) !== null) {
    found = true;
    const args = (m[2] ?? "").split(/[\s,]+/).filter(Boolean);
    if (!args.length || args.some((a) => !NUM_RE.test(a))) return false;
    rest = rest.replace(m[0], "");
  }
  return found && rest.trim() === "";
}

export interface IngestResult {
  ok: boolean;
  errors: string[];
  removed: string[];
  viewBox: string;
  node: IconNode[];
  suggestedStyle: IconStyle;
  hasRootSize: boolean;
  rootColors: string[];
}

export function ingestSvg(
  svg: string,
  opts: { precision: number; defaultStyle: IconStyle; styleHint?: IconStyle },
): IngestResult {
  const errors: string[] = [];
  const removed: string[] = [];
  const fail = (extra: string[]): IngestResult => ({
    ok: false, errors: [...errors, ...extra], removed: dedupeRemoved(removed), viewBox: "", node: [],
    suggestedStyle: opts.defaultStyle, hasRootSize: false, rootColors: [],
  });
  if (new TextEncoder().encode(svg).length > MAX_SVG_BYTES) {
    return fail([`Ukuran SVG melebihi ${MAX_SVG_BYTES / 1024} KB.`]);
  }
  const parsed = parseXml(svg);
  removed.push(...parsed.removed);
  if (parsed.errors.length || !parsed.root) return fail(parsed.errors);
  const root = parsed.root;

  // viewBox / ukuran root
  const hasRootSize = "width" in root.attrs || "height" in root.attrs;
  let viewBox = (root.attrs["viewBox"] ?? "").trim().replace(/,/g, " ").replace(/\s+/g, " ");
  if (viewBox) {
    const parts = viewBox.split(" ").map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n)) || (parts[2] ?? 0) <= 0 || (parts[3] ?? 0) <= 0) {
      return fail(["viewBox tidak valid (harus 4 angka, lebar/tinggi > 0)."]);
    }
    viewBox = parts.map((n) => fmtNum(n, opts.precision)).join(" ");
  } else {
    const w = parseFloat(root.attrs["width"] ?? "");
    const h = parseFloat(root.attrs["height"] ?? "");
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      viewBox = `0 0 ${fmtNum(w, opts.precision)} ${fmtNum(h, opts.precision)}`;
      removed.push("width/height root (diubah jadi viewBox)");
    } else {
      return fail(["viewBox tidak ada dan width/height root tidak bisa dipakai."]);
    }
  }
  if (hasRootSize && root.attrs["viewBox"]) removed.push("width/height root");

  for (const key of Object.keys(root.attrs)) {
    const lower = key.toLowerCase();
    if (
      lower.startsWith("on") || key === "class" || key === "style" || key === "href" ||
      key === "xlink:href" || key.startsWith("data-")
    ) {
      removed.push(`atribut ${key} pada <svg>`);
    }
  }
  const rootColors: string[] = [];
  for (const c of ["fill", "stroke"]) {
    const v = root.attrs[c];
    if (v && v !== "none" && v !== "currentColor") rootColors.push(v);
  }
  const rootStroke = root.attrs["stroke"];
  const rootFill = root.attrs["fill"];

  let nodeCount = 0;
  const ids = new Set<string>();

  const sanitize = (el: XmlEl, depth: number): IconNode | null => {
    if (depth > MAX_DEPTH) {
      const msg = `Kedalaman elemen melebihi ${MAX_DEPTH}.`;
      if (!errors.includes(msg)) errors.push(msg);
      return null;
    }
    const tag = el.tag;
    if (!BASE_ELEMENTS.has(tag) && !MULTI_ELEMENTS.has(tag)) {
      removed.push(`<${tag}>`);
      return null;
    }
    nodeCount++;
    if (nodeCount > MAX_NODES) {
      const msg = `Jumlah node melebihi ${MAX_NODES}.`;
      if (!errors.includes(msg)) errors.push(msg);
      return null;
    }
    const attrs: Record<string, AttrValue> = {};
    for (const [rawKey, rawVal] of Object.entries(el.attrs)) {
      const key = rawKey;
      const val = rawVal.trim();
      const lower = key.toLowerCase();
      if (
        lower.startsWith("on") || key === "class" || key === "style" ||
        key === "href" || key === "xlink:href" || key.startsWith("data-") ||
        key.includes(":")
      ) {
        removed.push(`atribut ${key} pada <${tag}>`);
        continue;
      }
      const allowed =
        GEOMETRY_ATTRS.has(key) || PRESENTATION_ATTRS.has(key) || REF_ATTRS.has(key) || key === "transform";
      if (!allowed) {
        removed.push(`atribut ${key} pada <${tag}>`);
        continue;
      }
      if (/javascript:|data:/i.test(val)) {
        removed.push(`atribut ${key} berbahaya pada <${tag}>`);
        continue;
      }
      if (COLOR_ATTRS.has(key)) {
        if (!validColor(val)) {
          removed.push(`warna tidak valid ${key}="${val}" pada <${tag}>`);
          continue;
        }
        attrs[key] = val;
        continue;
      }
      if (key === "d") {
        const err = validatePath(val);
        if (err) {
          errors.push(err);
          continue;
        }
        attrs[key] = roundNumbersInString(val.replace(/\s+/g, " ").trim(), opts.precision);
        continue;
      }
      if (key === "points") {
        const nums = val.split(/[\s,]+/).filter(Boolean);
        if (nums.length < 4 || nums.length % 2 !== 0 || nums.some((n) => !NUM_RE.test(n))) {
          errors.push(`points pada <${tag}> tidak valid.`);
          continue;
        }
        attrs[key] = nums.map((n) => fmtNum(parseFloat(n), opts.precision)).join(" ");
        continue;
      }
      if (key === "transform" || key === "gradientTransform") {
        if (!validTransform(val)) {
          removed.push(`transform tidak valid pada <${tag}>`);
          continue;
        }
        attrs[key] = roundNumbersInString(val.replace(/\s+/g, " ").trim(), opts.precision);
        continue;
      }
      if (key === "id") {
        if (!/^[A-Za-z][\w-]*$/.test(val)) {
          removed.push(`id tidak valid "${val}"`);
          continue;
        }
        if (ids.has(val)) errors.push(`ID ganda di dalam ikon: ${val}.`);
        ids.add(val);
        attrs[key] = val;
        continue;
      }
      if (key === "clip-path") {
        if (!/^url\(#[A-Za-z][\w-]*\)$/.test(val)) {
          removed.push(`clip-path tidak valid pada <${tag}>`);
          continue;
        }
        attrs[key] = val;
        continue;
      }
      if (key === "offset") {
        if (!/^\d+(\.\d+)?%?$/.test(val) && !NUM_RE.test(val)) {
          removed.push(`offset tidak valid pada <${tag}>`);
          continue;
        }
        attrs[key] = val.endsWith("%") ? val : roundNum(parseFloat(val), opts.precision);
        continue;
      }
      if (key === "gradientUnits") {
        if (val !== "userSpaceOnUse" && val !== "objectBoundingBox") {
          removed.push(`gradientUnits tidak valid`);
          continue;
        }
        attrs[key] = val;
        continue;
      }
      if (key === "stroke-linecap") {
        if (!["butt", "round", "square"].includes(val)) { removed.push(`stroke-linecap tidak valid`); continue; }
        attrs[key] = val; continue;
      }
      if (key === "stroke-linejoin") {
        if (!["miter", "round", "bevel"].includes(val)) { removed.push(`stroke-linejoin tidak valid`); continue; }
        attrs[key] = val; continue;
      }
      if (key === "fill-rule" || key === "clip-rule") {
        if (!["nonzero", "evenodd"].includes(val)) { removed.push(`${key} tidak valid`); continue; }
        attrs[key] = val; continue;
      }
      if (key === "stroke-dasharray") {
        if (val !== "none" && !/^[\d.,\s]+$/.test(val)) { removed.push(`stroke-dasharray tidak valid`); continue; }
        attrs[key] = val; continue;
      }
      if (NUMERIC_ATTRS.has(key)) {
        const cleaned = val.replace(/px$/, "");
        if (!NUM_RE.test(cleaned)) {
          removed.push(`atribut ${key}="${val}" bukan angka pada <${tag}>`);
          continue;
        }
        const n = parseFloat(cleaned);
        if (!Number.isFinite(n) || Math.abs(n) > 100000) {
          removed.push(`atribut ${key} di luar rentang wajar pada <${tag}>`);
          continue;
        }
        attrs[key] = roundNum(n, opts.precision);
        continue;
      }
      attrs[key] = val;
    }
    const children: IconNode[] = [];
    for (const child of el.children) {
      if (typeof child === "string") {
        if (child.trim()) removed.push(`teks di dalam <${tag}>`);
        continue;
      }
      // <g> tidak menghabiskan kedalaman: rantai grup bersarang (mis. hasil
      // transformasi berulang) digabung flattenGroups setelah sanitasi,
      // bukan ditolak. Batas node total tetap menjaga dari input patologis.
      const c = sanitize(child, tag === "g" ? depth : depth + 1);
      if (c) children.push(c);
    }
    if (tag === "g" && children.length === 0) {
      removed.push("elemen <g> kosong");
      return null;
    }
    return children.length ? [tag, attrs, children] : [tag, attrs];
  };

  const node: IconNode[] = [];
  for (const child of root.children) {
    if (typeof child === "string") {
      if (child.trim()) removed.push("teks di root svg");
      continue;
    }
    const c = sanitize(child, 1);
    if (c) node.push(c);
  }
  if (errors.length) return fail([]);
  if (!node.length) return fail(["Tidak ada elemen ikon yang lolos sanitasi."]);

  // Gabung rantai <g> anak-tunggal (transform dikomposisi jadi satu matrix)
  // agar kedalaman node tersimpan selalu minimal.
  const flatNode = flattenGroups(node, opts.precision);
  if (JSON.stringify(flatNode) !== JSON.stringify(node)) {
    removed.push("grup <g> bersarang digabung");
  }

  // referensi url(#id) harus internal
  const badRefs: string[] = [];
  walkNodes(flatNode, (n) => {
    for (const v of Object.values(n[1])) {
      if (typeof v === "string") {
        const m = /^url\(#([\w-]+)\)$/.exec(v);
        if (m && !ids.has(m[1] ?? "")) badRefs.push(m[1] ?? "");
      }
    }
  });
  if (badRefs.length) return fail([`Referensi url(#${badRefs[0]}) tidak ditemukan di ikon yang sama.`]);

  // klasifikasi gaya
  const literalColors = new Set<string>(rootColors);
  let hasGradient = false;
  let hasStroke = Boolean(rootStroke && rootStroke !== "none");
  let hasFill = Boolean(rootFill && rootFill !== "none");
  let fillNone = rootFill === "none";
  walkNodes(flatNode, (n) => {
    if (n[0] === "linearGradient" || n[0] === "radialGradient" || n[0] === "clipPath") hasGradient = true;
    const f = n[1]["fill"];
    const st = n[1]["stroke"];
    if (typeof f === "string") {
      if (f === "none") fillNone = true;
      else { hasFill = true; if (f !== "currentColor" && !f.startsWith("url(")) literalColors.add(f); }
    }
    if (typeof st === "string" && st !== "none") {
      hasStroke = true;
      if (st !== "currentColor" && !st.startsWith("url(")) literalColors.add(st);
    }
  });
  let suggested: IconStyle;
  if (hasGradient || literalColors.size >= 2) suggested = "multicolor";
  else if (hasStroke || fillNone) suggested = "stroke";
  else if (hasFill) suggested = "fill";
  else suggested = opts.defaultStyle;

  return {
    ok: true, errors: [], removed: dedupeRemoved(removed), viewBox, node: flatNode,
    suggestedStyle: opts.styleHint ?? suggested, hasRootSize, rootColors,
  };
}

export function walkNodes(node: IconNode[], fn: (n: IconNode) => void): void {
  for (const n of node) {
    fn(n);
    if (n[2]) walkNodes(n[2], fn);
  }
}

export function cloneNode(node: IconNode[]): IconNode[] {
  return JSON.parse(JSON.stringify(node)) as IconNode[];
}

// ---------- penggabungan grup bersarang ----------
// Transformasi ringan (flip/rotate/stroke/padding) dan auto-fix membungkus
// ikon dengan <g> baru. Tanpa penggabungan, klik berulang menumpuk belasan
// <g> anak-tunggal sampai melewati batas kedalaman sanitizer dan pratinjau
// editor gagal ("elemen <g> kosong ... Kedalaman elemen melebihi 12").
// flattenGroups menggabung rantai <g> anak-tunggal menjadi satu <g>:
// atribut presentasi anak menimpa induk (semantik pewarisan SVG), opacity
// dikalikan, dan transform dikomposisi menjadi satu matrix(...).

type Mat = [number, number, number, number, number, number];

function multiplyMat(m: Mat, n: Mat): Mat {
  // m ∘ n: n diterapkan ke titik lebih dulu (urutan daftar transform SVG).
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function parseTransform(v: string): Mat | null {
  const re = /(translate|scale|rotate|matrix|skewX|skewY)\s*\(([^)]*)\)/g;
  let result: Mat = [1, 0, 0, 1, 0, 0];
  let found = false;
  let rest = v;
  let m: RegExpExecArray | null;
  while ((m = re.exec(v)) !== null) {
    found = true;
    rest = rest.replace(m[0], "");
    const args = (m[2] ?? "").split(/[\s,]+/).filter(Boolean).map(Number);
    if (!args.length || args.some((a) => !Number.isFinite(a))) return null;
    let t: Mat;
    if (m[1] === "translate") {
      t = [1, 0, 0, 1, args[0] ?? 0, args[1] ?? 0];
    } else if (m[1] === "scale") {
      t = [args[0] ?? 1, 0, 0, args[1] ?? args[0] ?? 1, 0, 0];
    } else if (m[1] === "rotate") {
      const rad = ((args[0] ?? 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const rot: Mat = [cos, sin, -sin, cos, 0, 0];
      t = args.length >= 3
        ? multiplyMat(
            multiplyMat([1, 0, 0, 1, args[1] ?? 0, args[2] ?? 0], rot),
            [1, 0, 0, 1, -(args[1] ?? 0), -(args[2] ?? 0)],
          )
        : rot;
    } else if (m[1] === "matrix") {
      if (args.length !== 6) return null;
      t = args as Mat;
    } else if (m[1] === "skewX") {
      t = [1, 0, Math.tan(((args[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
    } else {
      t = [1, Math.tan(((args[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
    }
    result = multiplyMat(result, t);
  }
  return found && rest.trim() === "" ? result : null;
}

function isIdentityMat(m: Mat): boolean {
  const id: Mat = [1, 0, 0, 1, 0, 0];
  return m.every((v, i) => Math.abs(v - (id[i] ?? 0)) < 1e-9);
}

function mergeGroupAttrs(
  parent: Record<string, AttrValue>,
  child: Record<string, AttrValue>,
  precision: number,
): Record<string, AttrValue> | null {
  // clip-path tidak digabung: ruang koordinatnya bergantung posisi <g>.
  if ("clip-path" in parent || "clip-path" in child) return null;
  if (parent["id"] && child["id"] && parent["id"] !== child["id"]) return null;
  const out: Record<string, AttrValue> = { ...parent };
  for (const [k, v] of Object.entries(child)) {
    if (k === "transform") continue;
    // Hanya opacity grup yang berlipat lewat compositing; fill-opacity dan
    // stroke-opacity adalah properti warisan, nilai anak menimpa induk.
    if (k === "opacity" && typeof out[k] === "number" && typeof v === "number") {
      out[k] = roundNum((out[k] as number) * v, precision);
    } else {
      out[k] = v;
    }
  }
  const pt = typeof parent["transform"] === "string" ? parent["transform"] : undefined;
  const ct = typeof child["transform"] === "string" ? child["transform"] : undefined;
  if (pt && ct) {
    const pm = parseTransform(pt);
    const cm = parseTransform(ct);
    if (!pm || !cm) return null;
    const composed = multiplyMat(pm, cm).map((n) => roundNum(n, precision)) as Mat;
    if (isIdentityMat(composed)) delete out["transform"];
    else out["transform"] = `matrix(${composed.map((n) => fmtNum(n, precision)).join(" ")})`;
  } else if (pt ?? ct) {
    const only = (pt ?? ct) as string;
    const parsed = parseTransform(only);
    if (parsed && isIdentityMat(parsed)) delete out["transform"];
    else out["transform"] = only;
  } else {
    delete out["transform"];
  }
  return out;
}

export function flattenGroups(node: IconNode[], precision = 3): IconNode[] {
  const out: IconNode[] = [];
  for (const n of node) {
    const kids = n[2]?.length ? flattenGroups(n[2], precision) : undefined;
    const attrs: Record<string, AttrValue> = { ...n[1] };
    // Transform identitas (mis. padding 0) tidak perlu disimpan.
    if (typeof attrs["transform"] === "string") {
      const parsed = parseTransform(attrs["transform"]);
      if (parsed && isIdentityMat(parsed)) delete attrs["transform"];
    }
    let current: IconNode = kids?.length ? [n[0], attrs, kids] : [n[0], attrs];
    while (current[0] === "g" && current[2]?.length === 1 && current[2][0]?.[0] === "g") {
      const child = current[2][0] as IconNode;
      const merged = mergeGroupAttrs(current[1], child[1], precision);
      if (!merged) break;
      current = child[2]?.length ? ["g", merged, child[2]] : ["g", merged];
    }
    // <g> kosong tidak menggambar apa pun; <g> tanpa atribut dengan satu
    // anak adalah bungkus no-op.
    if (current[0] === "g" && !current[2]?.length) continue;
    if (current[0] === "g" && Object.keys(current[1]).length === 0 && current[2]?.length === 1) {
      const only = current[2][0] as IconNode;
      out.push(only);
      continue;
    }
    out.push(current);
  }
  return out;
}

/** Ringkas entri berulang: "elemen <g> kosong (×12)", bukan 12 baris sama. */
export function dedupeRemoved(removed: string[]): string[] {
  const counts = new Map<string, number>();
  for (const r of removed) counts.set(r, (counts.get(r) ?? 0) + 1);
  return [...counts.entries()].map(([r, c]) => (c > 1 ? `${r} (×${c})` : r));
}

export function nodeDepth(node: IconNode[]): number {
  if (!node.length) return 0;
  return Math.max(...node.map((n) => 1 + (n[2]?.length ? nodeDepth(n[2]) : 0)));
}

// ---------- token tema light/dark + cek kontras ----------
// Ikon stroke/fill berbasis currentColor otomatis mengikuti tema pemakai.
// Ikon multicolor warnanya literal: setiap warna literal unik menjadi token
// CSS variable --icon-c1, --icon-c2, ... (urutan kemunculan pertama di node,
// deterministik). Nilai bawaan light = warna asli (digelapkan hanya bila
// nyaris tenggelam di latar terang), nilai bawaan dark = warna asli yang
// diterangkan seperlunya agar tidak tenggelam di latar gelap. Token TIDAK
// disimpan di data ikon: diturunkan dari IconNode saat render/serialisasi/
// codegen, jadi ikon lama maupun impor baru (termasuk jadwal tren) otomatis
// theme-aware tanpa migrasi dan tanpa langkah manual. Pemakai paket dapat
// menimpa token lewat CSS variable; mode gelap terdeteksi dari
// prefers-color-scheme, class .dark, atau [data-theme="dark"].

export const THEME_LIGHT_BG = "#faf8ff";
export const THEME_DARK_BG = "#0f131c";
const COLOR_ROLE_ATTRS = ["fill", "stroke", "stop-color"] as const;
type ColorRole = (typeof COLOR_ROLE_ATTRS)[number];
const ROLE_SUFFIX: Record<ColorRole, string> = { fill: "f", stroke: "s", "stop-color": "o" };

export interface ThemeToken {
  /** Nama CSS variable, mis. "--icon-c1". */
  name: string;
  /** Warna literal asal di IconNode (ternormalisasi). */
  source: string;
  /** Nilai bawaan mode terang. */
  light: string;
  /** Nilai bawaan mode gelap. */
  dark: string;
  roles: ColorRole[];
  /** Rasio kontras nilai light terhadap latar terang acuan. */
  lightContrast: number;
  /** Rasio kontras nilai dark terhadap latar gelap acuan. */
  darkContrast: number;
  adaptedLight: boolean;
  adaptedDark: boolean;
  /** Alpha efektif terkecil pemakaian warna ini (opacity elemen diperhitungkan). */
  alpha: number;
}

export interface ContrastReport {
  mode: "currentColor" | "tokens" | "none";
  tokens: ThemeToken[];
  warnings: string[];
}

interface Rgba { r: number; g: number; b: number; a: number }

export function parseColorValue(v: string): Rgba | null {
  const t = v.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(t);
  if (hex && [3, 4, 6, 8].includes((hex[1] ?? "").length)) {
    const h = hex[1] ?? "";
    const part = (s: string) => parseInt(s.length === 1 ? s + s : s, 16);
    if (h.length <= 4) {
      return {
        r: part(h.charAt(0)), g: part(h.charAt(1)), b: part(h.charAt(2)),
        a: h.length === 4 ? part(h.charAt(3)) / 255 : 1,
      };
    }
    return {
      r: part(h.slice(0, 2)), g: part(h.slice(2, 4)), b: part(h.slice(4, 6)),
      a: h.length === 8 ? part(h.slice(6, 8)) / 255 : 1,
    };
  }
  const rgb = /^rgba?\(\s*([\d.]+)(%?)\s*,\s*([\d.]+)(%?)\s*,\s*([\d.]+)(%?)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(t);
  if (rgb) {
    const chan = (n: string, pct: string) => Math.max(0, Math.min(255, pct ? (parseFloat(n) / 100) * 255 : parseFloat(n)));
    return {
      r: chan(rgb[1] ?? "0", rgb[2] ?? ""), g: chan(rgb[3] ?? "0", rgb[4] ?? ""),
      b: chan(rgb[5] ?? "0", rgb[6] ?? ""),
      a: rgb[7] !== undefined ? Math.max(0, Math.min(1, parseFloat(rgb[7]))) : 1,
    };
  }
  const hsl = /^hsla?\(\s*([\d.]+)\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(t);
  if (hsl) {
    const { r, g, b } = hslToRgb(
      parseFloat(hsl[1] ?? "0") / 360, parseFloat(hsl[2] ?? "0") / 100, parseFloat(hsl[3] ?? "0") / 100,
    );
    return { r, g, b, a: hsl[4] !== undefined ? Math.max(0, Math.min(1, parseFloat(hsl[4]))) : 1 };
  }
  return null;
}

function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const hue = ((h % 1) + 1) % 1;
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const chan = (t0: number) => {
    let t = t0;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return {
    r: Math.round(chan(hue + 1 / 3) * 255),
    g: Math.round(chan(hue) * 255),
    b: Math.round(chan(hue - 1 / 3) * 255),
  };
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return { h, s, l };
}

function colorToCss(c: Rgba): string {
  const hex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  if (c.a >= 0.999) return `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`;
  return `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${fmtNum(c.a, 3)})`;
}

function relativeLuminance(c: { r: number; g: number; b: number }): number {
  const chan = (n: number) => {
    const v = n / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * chan(c.r) + 0.7152 * chan(c.g) + 0.0722 * chan(c.b);
}

export function contrastRatio(fg: string, bg: string): number {
  const a = parseColorValue(fg);
  const b = parseColorValue(bg);
  if (!a || !b) return 0;
  const la = relativeLuminance(a), lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Kontras efektif warna ber-alpha yang dikomposit di atas latar. */
function effectiveContrast(c: Rgba, alpha: number, bg: Rgba): number {
  const a = Math.max(0, Math.min(1, alpha));
  const comp = {
    r: c.r * a + bg.r * (1 - a),
    g: c.g * a + bg.g * (1 - a),
    b: c.b * a + bg.b * (1 - a),
  };
  const lc = relativeLuminance(comp), lb = relativeLuminance(bg);
  return (Math.max(lc, lb) + 0.05) / (Math.min(lc, lb) + 0.05);
}

/**
 * Geser lightness (hue/saturasi dipertahankan) sampai kontras terhadap latar
 * mencapai target. Arah "lighten" untuk latar gelap, "darken" untuk terang.
 */
function adaptForBackground(c: Rgba, bg: string, target: number, dir: "lighten" | "darken"): Rgba {
  if (contrastRatio(colorToCss({ ...c, a: 1 }), bg) >= target) return c;
  const { h, s, l } = rgbToHsl(c.r, c.g, c.b);
  // Saat menggelapkan warna pastel nyaris-putih, saturasi HSL mentah membuat
  // krem pucat berubah oranye jenuh. Pertahankan kroma ((1-|2L-1|)*S) agar
  // hasil tetap pastel lembut; saat menerangkan untuk mode gelap saturasi
  // dipertahankan agar identitas warna tidak pudar.
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  let best = c;
  for (let step = 1; step <= 100; step++) {
    const nl = dir === "lighten" ? Math.min(1, l + step * 0.01) : Math.max(0, l - step * 0.01);
    const ns = dir === "darken"
      ? Math.min(1, chroma / Math.max(0.01, 1 - Math.abs(2 * nl - 1)))
      : s;
    const rgb = hslToRgb(h, ns, nl);
    best = { ...rgb, a: c.a };
    if (contrastRatio(colorToCss({ ...best, a: 1 }), bg) >= target) break;
    if (nl === 0 || nl === 1) break;
  }
  return best;
}

function isLiteralColor(v: unknown): v is string {
  return typeof v === "string" && v !== "none" && v !== "currentColor" && !v.startsWith("url(");
}

export function themeTokensForNode(node: IconNode[]): ThemeToken[] {
  const order: string[] = [];
  const byKey = new Map<string, { source: string; roles: Set<ColorRole>; alpha: number }>();
  const visit = (nodes: IconNode[], inheritedOpacity: number) => {
    for (const n of nodes) {
      const ownOpacity = typeof n[1]["opacity"] === "number" ? (n[1]["opacity"] as number) : 1;
      const opacity = inheritedOpacity * ownOpacity;
      for (const role of COLOR_ROLE_ATTRS) {
        const v = n[1][role];
        if (!isLiteralColor(v)) continue;
        const parsed = parseColorValue(v);
        const key = parsed ? colorToCss(parsed) : v.trim().toLowerCase();
        const roleOpacityKey = role === "fill" ? "fill-opacity" : role === "stroke" ? "stroke-opacity" : "stop-opacity";
        const roleOpacity = typeof n[1][roleOpacityKey] === "number" ? (n[1][roleOpacityKey] as number) : 1;
        const alpha = opacity * roleOpacity * (parsed?.a ?? 1);
        const existing = byKey.get(key);
        if (existing) {
          existing.roles.add(role);
          existing.alpha = Math.min(existing.alpha, alpha);
        } else {
          byKey.set(key, { source: key, roles: new Set([role]), alpha });
          order.push(key);
        }
      }
      if (n[2]) visit(n[2], opacity);
    }
  };
  visit(node, 1);
  return order.map((key, i) => {
    const entry = byKey.get(key) as { source: string; roles: Set<ColorRole>; alpha: number };
    const parsed = parseColorValue(entry.source);
    const roles = COLOR_ROLE_ATTRS.filter((r) => entry.roles.has(r));
    if (!parsed) {
      return {
        name: `--icon-c${i + 1}`, source: entry.source, light: entry.source, dark: entry.source,
        roles, lightContrast: 0, darkContrast: 0, adaptedLight: false, adaptedDark: false,
        alpha: entry.alpha,
      };
    }
    // Garis (stroke) menentukan bentuk: ambang terang lebih ketat daripada
    // isi (fill) yang biasanya terkurung outline/warna lain.
    const lightTarget = roles.includes("stroke") ? 2.5 : 1.35;
    const lightRgb = adaptForBackground(parsed, THEME_LIGHT_BG, lightTarget, "darken");
    const darkRgb = adaptForBackground(parsed, THEME_DARK_BG, 3, "lighten");
    const light = colorToCss(lightRgb);
    const dark = colorToCss(darkRgb);
    return {
      name: `--icon-c${i + 1}`,
      source: entry.source,
      light,
      dark,
      roles,
      lightContrast: contrastRatio(light, THEME_LIGHT_BG),
      darkContrast: contrastRatio(dark, THEME_DARK_BG),
      adaptedLight: light !== entry.source,
      adaptedDark: dark !== entry.source,
      alpha: entry.alpha,
    };
  });
}

export function contrastReport(core: Pick<IconCore, "style" | "node">): ContrastReport {
  const tokens = themeTokensForNode(core.node);
  if (!tokens.length) {
    return { mode: core.style === "multicolor" ? "none" : "currentColor", tokens, warnings: [] };
  }
  const lightBg = parseColorValue(THEME_LIGHT_BG) as Rgba;
  const darkBg = parseColorValue(THEME_DARK_BG) as Rgba;
  const warnings: string[] = [];
  for (const token of tokens) {
    const lightRgb = parseColorValue(token.light);
    const darkRgb = parseColorValue(token.dark);
    if (!lightRgb || !darkRgb) {
      warnings.push(`Warna ${token.source} (${token.name}) tidak bisa dianalisis kontrasnya; periksa manual di kedua mode.`);
      continue;
    }
    // Adaptasi menjamin kontras warna opak; yang masih bisa tenggelam adalah
    // pemakaian ber-alpha rendah (komposit mendekati latar).
    const minRatio = token.roles.includes("stroke") ? 2 : 1.15;
    const effLight = effectiveContrast(lightRgb, token.alpha, lightBg);
    const effDark = effectiveContrast(darkRgb, token.alpha, darkBg);
    if (effLight < minRatio) {
      warnings.push(
        `Warna ${token.source} (${token.name}) berisiko tenggelam di mode terang: kontras efektif ${effLight.toFixed(2)}:1 (alpha ${fmtNum(token.alpha, 2)}).`,
      );
    }
    if (effDark < minRatio) {
      warnings.push(
        `Warna ${token.source} (${token.name}) berisiko tenggelam di mode gelap: kontras efektif ${effDark.toFixed(2)}:1 (alpha ${fmtNum(token.alpha, 2)}).`,
      );
    }
  }
  return { mode: "tokens", tokens, warnings };
}

function fnvHash(s: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0").slice(0, 6);
}

export function themeClassPrefix(name: string, node: IconNode[]): string {
  return `ic-${normalizeKebab(name) || "icon"}-${fnvHash(stableStringify(node))}`;
}

function tokenClass(prefix: string, token: ThemeToken, role: ColorRole): string {
  return `${prefix}-${token.name.slice(7)}${ROLE_SUFFIX[role]}`;
}

/**
 * CSS token untuk dokumen (inline SVG di HTML / file SVG mandiri).
 * Urutan: bawaan terang → prefers-color-scheme gelap (kecuali dipaksa
 * data-theme="light") → .dark/[data-theme="dark"] → paksa terang →
 * .icon-theme-light/.icon-theme-dark pada pembungkus (mis. pratinjau
 * Playground) yang menang atas tema halaman.
 */
export function themeCss(tokens: ThemeToken[], prefix: string): string {
  if (!tokens.length) return "";
  const rules = (pick: (t: ThemeToken) => string, wrap: (sel: string) => string) =>
    tokens
      .flatMap((t) => t.roles.map((role) => `${wrap(`.${tokenClass(prefix, t, role)}`)}{${role}:var(${t.name},${pick(t)})}`))
      .join("");
  return [
    rules((t) => t.light, (s) => s),
    `@media (prefers-color-scheme:dark){${rules((t) => t.dark, (s) => `:root:not([data-theme="light"]) ${s}`)}}`,
    rules((t) => t.dark, (s) => `.dark ${s},[data-theme="dark"] ${s}`),
    rules((t) => t.light, (s) => `[data-theme="light"] ${s}`),
    rules((t) => t.light, (s) => `:root .icon-theme-light ${s}`),
    rules((t) => t.dark, (s) => `:root .icon-theme-dark ${s}`),
  ].join("");
}

/** Varian shadow DOM (web components): deteksi tema lewat :host-context. */
export function themeCssShadow(tokens: ThemeToken[], prefix: string): string {
  if (!tokens.length) return "";
  const rules = (pick: (t: ThemeToken) => string, wrap: (sel: string) => string) =>
    tokens
      .flatMap((t) => t.roles.map((role) => `${wrap(`.${tokenClass(prefix, t, role)}`)}{${role}:var(${t.name},${pick(t)})}`))
      .join("");
  return [
    rules((t) => t.light, (s) => s),
    `@media (prefers-color-scheme:dark){${rules((t) => t.dark, (s) => s)}}`,
    rules((t) => t.dark, (s) => `:host-context(.dark) ${s},:host-context([data-theme="dark"]) ${s}`),
    rules((t) => t.light, (s) => `:host-context([data-theme="light"]) ${s}`),
    rules((t) => t.light, (s) => `:host(.icon-theme-light) ${s}`),
    rules((t) => t.dark, (s) => `:host(.icon-theme-dark) ${s}`),
  ].join("");
}

export interface ThemedIcon {
  /** Node dengan class token; atribut warna tetap nilai light sebagai fallback. */
  node: IconNode[];
  tokens: ThemeToken[];
  prefix: string;
  css: string;
  shadowCss: string;
}

export function themedIcon(core: Pick<IconCore, "name" | "node">): ThemedIcon {
  const tokens = themeTokensForNode(core.node);
  const prefix = themeClassPrefix(core.name, core.node);
  if (!tokens.length) return { node: cloneNode(core.node), tokens, prefix, css: "", shadowCss: "" };
  const bySource = new Map(tokens.map((t) => [t.source, t]));
  const mapNode = (nodes: IconNode[]): IconNode[] =>
    nodes.map((n) => {
      const attrs: Record<string, AttrValue> = { ...n[1] };
      const classes: string[] = [];
      for (const role of COLOR_ROLE_ATTRS) {
        const v = attrs[role];
        if (!isLiteralColor(v)) continue;
        const parsed = parseColorValue(v);
        const token = bySource.get(parsed ? colorToCss(parsed) : v.trim().toLowerCase());
        if (!token) continue;
        attrs[role] = token.light;
        classes.push(tokenClass(prefix, token, role));
      }
      if (classes.length) {
        attrs["class"] = [typeof attrs["class"] === "string" ? attrs["class"] : "", ...classes]
          .filter(Boolean)
          .join(" ");
      }
      const kids = n[2] ? mapNode(n[2]) : undefined;
      return kids?.length ? [n[0], attrs, kids] : [n[0], attrs];
    });
  return {
    node: mapNode(core.node),
    tokens,
    prefix,
    css: themeCss(tokens, prefix),
    shadowCss: themeCssShadow(tokens, prefix),
  };
}

/**
 * Node dengan warna literal diganti var(--icon-cN, <light>) untuk target yang
 * merender lewat style inline (Svelte). Nilai token didefinisikan pemakai
 * atau bawaan light-dark() pada elemen root.
 */
export function varThemedNode(node: IconNode[], tokens: ThemeToken[]): IconNode[] {
  if (!tokens.length) return cloneNode(node);
  const bySource = new Map(tokens.map((t) => [t.source, t]));
  const mapNode = (nodes: IconNode[]): IconNode[] =>
    nodes.map((n) => {
      const attrs: Record<string, AttrValue> = { ...n[1] };
      for (const role of COLOR_ROLE_ATTRS) {
        const v = attrs[role];
        if (!isLiteralColor(v)) continue;
        const parsed = parseColorValue(v);
        const token = bySource.get(parsed ? colorToCss(parsed) : v.trim().toLowerCase());
        if (token) attrs[role] = `var(${token.name}, ${token.light})`;
      }
      const kids = n[2] ? mapNode(n[2]) : undefined;
      return kids?.length ? [n[0], attrs, kids] : [n[0], attrs];
    });
  return mapNode(node);
}

/** Definisi variabel token bawaan light-dark() untuk root Svelte. */
export function themeVarDefaults(tokens: ThemeToken[]): string {
  return tokens.map((t) => `${t.name}:light-dark(${t.light}, ${t.dark});`).join("");
}

// ---------- serialisasi kanonik ----------

const ATTR_ORDER = [
  "id", "class", "d", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "width", "height",
  "points", "transform", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
  "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset", "opacity", "fill-opacity",
  "stroke-opacity", "fill-rule", "clip-rule", "clip-path", "offset", "stop-color", "stop-opacity",
  "gradientUnits", "gradientTransform", "fx", "fy",
];

export function serializeChildren(node: IconNode[]): string {
  // Serialisasi kanonik selalu rata: node lama yang terlanjur bersarang
  // dalam tetap menghasilkan SVG yang lolos sanitizer saat diimpor ulang
  // (mis. kode di editor inspektor).
  return flattenGroups(node)
    .map((n) => {
      const keys = Object.keys(n[1]).sort((a, b) => {
        const ia = ATTR_ORDER.indexOf(a), ib = ATTR_ORDER.indexOf(b);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b);
      });
      const attrs = keys
        .map((k) => {
          const v = n[1][k];
          return ` ${k}="${escapeAttr(typeof v === "number" ? fmtNum(v, 6) : String(v))}"`;
        })
        .join("");
      const kids = n[2]?.length ? serializeChildren(n[2]) : "";
      return kids ? `<${n[0]}${attrs}>${kids}</${n[0]}>` : `<${n[0]}${attrs}/>`;
    })
    .join("");
}

export interface SerializeOpts {
  size?: number;
  color?: string;
  strokeWidth?: number;
  linecap?: string;
  linejoin?: string;
  /**
   * Tema warna literal (multicolor): "auto" menyematkan token CSS variable
   * --icon-cN + <style> light/dark; "light"/"dark" menulis nilai token mode
   * itu langsung (mis. ekspor PNG). Tanpa opsi: serialisasi kanonik literal
   * (editor kode, budget byte, hash) tidak berubah.
   */
  theme?: "auto" | "light" | "dark";
}

export function serializeSvg(core: IconCore, opts: SerializeOpts = {}): string {
  const root: string[] = [`xmlns="http://www.w3.org/2000/svg"`, `viewBox="${escapeAttr(core.viewBox)}"`];
  if (opts.size) root.push(`width="${opts.size}"`, `height="${opts.size}"`);
  if (core.style === "stroke") {
    root.push(
      `fill="none"`,
      `stroke="${escapeAttr(opts.color ?? "currentColor")}"`,
      `stroke-width="${fmtNum(opts.strokeWidth ?? 2)}"`,
      `stroke-linecap="${escapeAttr(opts.linecap ?? "round")}"`,
      `stroke-linejoin="${escapeAttr(opts.linejoin ?? "round")}"`,
    );
  } else if (core.style === "fill") {
    root.push(`fill="${escapeAttr(opts.color ?? "currentColor")}"`);
  }
  if (opts.theme) {
    const themed = themedIcon(core);
    if (themed.tokens.length) {
      if (opts.theme === "auto") {
        return `<svg ${root.join(" ")}><style>${themed.css}</style>${serializeChildren(themed.node)}</svg>`;
      }
      const bySource = new Map(themed.tokens.map((t) => [t.source, t]));
      const replace = (nodes: IconNode[]): IconNode[] =>
        nodes.map((n) => {
          const attrs: Record<string, AttrValue> = { ...n[1] };
          for (const role of COLOR_ROLE_ATTRS) {
            const v = attrs[role];
            if (!isLiteralColor(v)) continue;
            const parsed = parseColorValue(v);
            const token = bySource.get(parsed ? colorToCss(parsed) : v.trim().toLowerCase());
            if (token) attrs[role] = opts.theme === "dark" ? token.dark : token.light;
          }
          const kids = n[2] ? replace(n[2]) : undefined;
          return kids?.length ? [n[0], attrs, kids] : [n[0], attrs];
        });
      return `<svg ${root.join(" ")}>${serializeChildren(replace(core.node))}</svg>`;
    }
  }
  return `<svg ${root.join(" ")}>${serializeChildren(core.node)}</svg>`;
}

// ---------- linter L001–L015 ----------

export interface OtherIconRef {
  id: string;
  name: string;
  hash: string;
  aliases: string[];
}

function collectBounds(node: IconNode[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  };
  const num = (n: IconNode, k: string) => (typeof n[1][k] === "number" ? (n[1][k] as number) : NaN);
  walkNodes(node, (n) => {
    if (n[0] === "circle") { const cx = num(n, "cx"), cy = num(n, "cy"), r = num(n, "r"); add(cx - r, cy - r); add(cx + r, cy + r); }
    else if (n[0] === "ellipse") { const cx = num(n, "cx"), cy = num(n, "cy"); add(cx - num(n, "rx"), cy - num(n, "ry")); add(cx + num(n, "rx"), cy + num(n, "ry")); }
    else if (n[0] === "rect") { add(num(n, "x") || 0, num(n, "y") || 0); add((num(n, "x") || 0) + num(n, "width"), (num(n, "y") || 0) + num(n, "height")); }
    else if (n[0] === "line") { add(num(n, "x1"), num(n, "y1")); add(num(n, "x2"), num(n, "y2")); }
    else if ((n[0] === "polyline" || n[0] === "polygon") && typeof n[1]["points"] === "string") {
      const nums = (n[1]["points"] as string).split(/[\s,]+/).filter(Boolean).map(Number);
      for (let i = 0; i + 1 < nums.length; i += 2) add(nums[i] ?? NaN, nums[i + 1] ?? NaN);
    } else if (n[0] === "path" && typeof n[1]["d"] === "string") {
      // Perkiraan kasar dari pasangan angka absolut (peringatan saja).
      const d = n[1]["d"] as string;
      const abs = d.match(/[MLHVCSQTAZ][^MLHVCSQTAZmlhvcsqtaz]*/g) ?? [];
      for (const seg of abs) {
        const nums = (seg.slice(1).match(/[+-]?(\d+\.?\d*|\.\d+)/g) ?? []).map(Number);
        const cmd = seg.charAt(0);
        if (cmd === "H") nums.forEach((x) => add(x, NaN));
        else if (cmd === "V") nums.forEach((y) => add(NaN, y));
        else if (cmd !== "A") for (let i = 0; i + 1 < nums.length; i += 2) add(nums[i] ?? NaN, nums[i + 1] ?? NaN);
      }
    }
  });
  if (!Number.isFinite(minX) && !Number.isFinite(minY)) return null;
  return { minX, minY, maxX, maxY };
}

export function lintIcon(
  core: IconCore,
  cfg: CollectionCfg,
  others: OtherIconRef[],
  opts: { selfId?: string; hasRootSize?: boolean } = {},
): LintIssue[] {
  const issues: LintIssue[] = [];
  const push = (id: string, severity: "error" | "warning", message: string, autofix: boolean) =>
    issues.push({ id, severity, message, autofix });

  const vb = core.viewBox.split(/\s+/).map(Number);
  const expected = `0 0 ${cfg.grid} ${cfg.grid}`;
  if (core.viewBox !== expected) {
    const square = vb.length === 4 && vb[2] === vb[3] && (vb[2] ?? 0) > 0;
    push("L001", "error", `viewBox "${core.viewBox}" tidak sama dengan grid koleksi "${expected}".`, square);
  }
  if (opts.hasRootSize) push("L002", "warning", "Root SVG memiliki width/height (sudah dihapus saat normalisasi).", true);

  const literal: string[] = [];
  const strokeWidths = new Set<number>();
  const ids: string[] = [];
  let hasEmpty = false;
  let hasText = false;
  let hasDisallowed = false;
  let precisionBad = false;
  walkNodes(core.node, (n) => {
    if (!BASE_ELEMENTS.has(n[0]) && !MULTI_ELEMENTS.has(n[0])) hasDisallowed = true;
    if (n[0] === "text") hasText = true;
    if ((n[0] === "g" || n[0] === "defs" || n[0] === "clipPath") && !n[2]?.length) hasEmpty = true;
    for (const [k, v] of Object.entries(n[1])) {
      if (!GEOMETRY_ATTRS.has(k) && !PRESENTATION_ATTRS.has(k) && !REF_ATTRS.has(k) && k !== "transform") hasDisallowed = true;
      if ((k === "fill" || k === "stroke") && typeof v === "string" && v !== "none" && v !== "currentColor" && !v.startsWith("url(")) literal.push(v);
      if (k === "stroke-width" && typeof v === "number") strokeWidths.add(v);
      if (k === "id" && typeof v === "string") ids.push(v);
      if (typeof v === "number" && Math.abs(v - roundNum(v, cfg.precision)) > 1e-9) precisionBad = true;
      if (k === "d" && typeof v === "string") {
        const nums = v.match(/[+-]?(\d+\.?\d*|\.\d+)/g) ?? [];
        if (nums.some((x) => (x.split(".")[1]?.length ?? 0) > cfg.precision)) precisionBad = true;
        const err = validatePath(v);
        if (err) push("L008", "error", err, false);
      }
    }
  });
  if (core.style !== "multicolor" && literal.length) {
    push("L003", "error", `Gaya ${core.style} memakai warna literal (${[...new Set(literal)].join(", ")}); gunakan currentColor.`, true);
  }
  if (hasDisallowed) push("L004", "error", "Ada elemen/atribut di luar allowlist sanitizer.", false);
  if (core.style === "stroke" && strokeWidths.size > 1) {
    push("L005", "warning", `Stroke tidak seragam (${[...strokeWidths].join(", ")}); default koleksi ${cfg.strokeWidth}.`, true);
  }
  const bounds = collectBounds(core.node);
  if (bounds && vb.length === 4) {
    const [vx = 0, vy = 0, vw = cfg.grid, vh = cfg.grid] = vb;
    if (bounds.minX < vx || bounds.minY < vy || bounds.maxX > vx + vw || bounds.maxY > vy + vh) {
      push("L006", "warning", "Geometri (perkiraan) keluar dari viewBox.", false);
    } else if (
      bounds.minX < vx + cfg.padding || bounds.minY < vy + cfg.padding ||
      bounds.maxX > vx + vw - cfg.padding || bounds.maxY > vy + vh - cfg.padding
    ) {
      push("L006", "warning", `Geometri lebih dekat dari padding minimum ${cfg.padding} unit ke tepi viewBox.`, false);
    }
  }
  const dupIds = ids.filter((id, i) => ids.indexOf(id) !== i);
  const unprefixed = ids.filter((id) => !id.startsWith(`${core.name}-`));
  if (dupIds.length) push("L007", "error", `ID ganda di dalam ikon: ${[...new Set(dupIds)].join(", ")}.`, true);
  else if (unprefixed.length) push("L007", "error", `ID (${unprefixed.join(", ")}) belum diberi prefix nama ikon.`, true);
  if (precisionBad) push("L008", "warning", `Presisi koordinat melebihi ${cfg.precision} desimal.`, true);
  const bytes = new TextEncoder().encode(serializeSvg(core)).length;
  if (bytes > cfg.budgetBytes) push("L009", "warning", `Ukuran ikon ${bytes} byte melebihi budget ${cfg.budgetBytes} byte.`, false);

  if (!NAME_RE.test(core.name) || core.name.length > 64) {
    push("L010", "error", `Nama "${core.name}" bukan kebab-case valid (maks 64, mulai huruf).`, false);
  } else {
    const othersFiltered = others.filter((o) => o.id !== opts.selfId);
    const nameClash = othersFiltered.find((o) => o.name === core.name);
    const aliasClash = othersFiltered.find((o) => o.aliases.includes(core.name));
    const pascalClash = othersFiltered.find((o) => o.name !== core.name && pascalCase(o.name) === pascalCase(core.name));
    if (nameClash) push("L010", "error", `Nama "${core.name}" sudah dipakai ikon lain.`, false);
    else if (aliasClash) push("L010", "error", `Nama "${core.name}" bentrok dengan alias ikon "${aliasClash.name}".`, false);
    else if (pascalClash) push("L010", "error", `Nama bentrok setelah PascalCase dengan "${pascalClash.name}".`, false);
  }
  if (hasEmpty) push("L011", "warning", "Ada elemen kosong/tersembunyi.", true);
  const depth = nodeDepth(core.node);
  if (depth > MAX_DEPTH) {
    push("L011", "warning", `Grup <g> bersarang terlalu dalam (kedalaman ${depth} > ${MAX_DEPTH}); auto-fix menggabungkannya.`, true);
  }
  if (hasText) push("L012", "error", "Ikon mengandung teks; teks harus berupa path.", false);
  const lic = core.metadata.license.trim();
  if (!lic || lic.toLowerCase() === "unknown" || !core.metadata.source.trim()) {
    push("L013", "error", "Lisensi dan/atau sumber belum terisi (memblokir rilis).", false);
  }
  const hash = canonicalHash(core);
  const dup = others.find((o) => o.id !== opts.selfId && o.hash === hash);
  if (dup) push("L014", "warning", `Duplikat visual dengan ikon "${dup.name}" (hash sama).`, false);
  // L015 kontras light/dark: token tema mengadaptasi warna opak, jadi yang
  // diperingatkan hanya warna yang tetap berisiko tenggelam (alpha rendah /
  // tidak teranalisis) di salah satu mode.
  for (const warning of contrastReport(core).warnings) {
    push("L015", "warning", warning, false);
  }
  return issues;
}

export function lintStatus(issues: LintIssue[]): "clean" | "warning" | "error" {
  if (issues.some((i) => i.severity === "error")) return "error";
  if (issues.length) return "warning";
  return "clean";
}

// ---------- auto-fix aman + edit ringan ----------

function mapNodes(node: IconNode[], fn: (n: IconNode) => IconNode | null): IconNode[] {
  const out: IconNode[] = [];
  for (const n of node) {
    const kids = n[2] ? mapNodes(n[2], fn) : undefined;
    const copy: IconNode = kids?.length ? [n[0], { ...n[1] }, kids] : [n[0], { ...n[1] }];
    const mapped = fn(copy);
    if (mapped) out.push(mapped);
  }
  return out;
}

export function prefixIds(node: IconNode[], prefix: string): IconNode[] {
  const renames = new Map<string, string>();
  walkNodes(node, (n) => {
    const id = n[1]["id"];
    if (typeof id === "string" && !id.startsWith(`${prefix}-`)) renames.set(id, `${prefix}-${id}`);
  });
  if (!renames.size) return cloneNode(node);
  return mapNodes(cloneNode(node), (n) => {
    for (const [k, v] of Object.entries(n[1])) {
      if (k === "id" && typeof v === "string" && renames.has(v)) n[1][k] = renames.get(v) ?? v;
      else if (typeof v === "string") {
        const m = /^url\(#([\w-]+)\)$/.exec(v);
        if (m && renames.has(m[1] ?? "")) n[1][k] = `url(#${renames.get(m[1] ?? "")})`;
      }
    }
    return n;
  });
}

export function applyAutofix(core: IconCore, cfg: CollectionCfg): IconCore {
  let node = cloneNode(core.node);
  let viewBox = core.viewBox;
  const vb = viewBox.split(/\s+/).map(Number);
  // L001: skala ke grid bila viewBox persegi
  if (viewBox !== `0 0 ${cfg.grid} ${cfg.grid}` && vb.length === 4 && vb[2] === vb[3] && (vb[2] ?? 0) > 0) {
    const scale = cfg.grid / (vb[2] ?? cfg.grid);
    const tx = -(vb[0] ?? 0) * scale;
    const ty = -(vb[1] ?? 0) * scale;
    node = [["g", { transform: `translate(${fmtNum(tx, cfg.precision)} ${fmtNum(ty, cfg.precision)}) scale(${fmtNum(scale, cfg.precision)})` }, node]];
    viewBox = `0 0 ${cfg.grid} ${cfg.grid}`;
  }
  node = mapNodes(node, (n) => {
    // L011 elemen kosong
    if ((n[0] === "g" || n[0] === "defs" || n[0] === "clipPath") && !n[2]?.length) return null;
    for (const [k, v] of Object.entries(n[1])) {
      // L003 warna literal -> currentColor (selain multicolor)
      if (core.style !== "multicolor" && (k === "fill" || k === "stroke") && typeof v === "string" && v !== "none" && !v.startsWith("url(")) {
        n[1][k] = "currentColor";
      }
      // L005 stroke seragam
      if (k === "stroke-width") n[1][k] = cfg.strokeWidth;
      // L008 presisi
      if (typeof v === "number") n[1][k] = roundNum(v, cfg.precision);
      if ((k === "d" || k === "points" || k === "transform") && typeof v === "string") {
        n[1][k] = roundNumbersInString(v, cfg.precision);
      }
    }
    return n;
  });
  // L007 prefix id
  node = prefixIds(node, core.name);
  // L011 grup bersarang: gabung rantai <g> anak-tunggal (termasuk bungkus
  // skala L001 di atas) agar kedalaman node kembali minimal.
  node = flattenGroups(node, cfg.precision);
  return { ...core, viewBox, node };
}

export type TransformOp = "recolor" | "strokeWidth" | "flipH" | "flipV" | "rotate90" | "padScale";

export function applyTransform(core: IconCore, cfg: CollectionCfg, op: TransformOp, value?: number): IconCore {
  const grid = cfg.grid;
  if (op === "recolor") {
    const node = mapNodes(cloneNode(core.node), (n) => {
      for (const k of ["fill", "stroke"]) {
        const v = n[1][k];
        if (typeof v === "string" && v !== "none" && !v.startsWith("url(")) n[1][k] = "currentColor";
      }
      return n;
    });
    return { ...core, node: flattenGroups(node, cfg.precision) };
  }
  if (op === "strokeWidth") {
    const w = value ?? cfg.strokeWidth;
    let touched = false;
    const node = mapNodes(cloneNode(core.node), (n) => {
      if ("stroke-width" in n[1]) { n[1]["stroke-width"] = w; touched = true; }
      return n;
    });
    void touched;
    // Ikon stroke tanpa stroke-width eksplisit memakai prop/default; catat
    // sebagai atribut pada grup pembungkus agar tersimpan di IconNode.
    // flattenGroups menggabung bungkus ini dengan grup yang sudah ada,
    // jadi klik berulang tidak menumpuk <g> baru.
    return { ...core, node: flattenGroups([["g", { "stroke-width": w }, node]], cfg.precision) };
  }
  // Bungkus transform digabung flattenGroups dengan grup pembungkus
  // sebelumnya (transform dikomposisi jadi satu matrix), bukan ditumpuk.
  if (op === "flipH") return { ...core, node: flattenGroups([["g", { transform: `translate(${grid} 0) scale(-1 1)` }, cloneNode(core.node)]], cfg.precision) };
  if (op === "flipV") return { ...core, node: flattenGroups([["g", { transform: `translate(0 ${grid}) scale(1 -1)` }, cloneNode(core.node)]], cfg.precision) };
  if (op === "rotate90") return { ...core, node: flattenGroups([["g", { transform: `rotate(90 ${grid / 2} ${grid / 2})` }, cloneNode(core.node)]], cfg.precision) };
  // padScale: value = padding target (unit); skala konten ke dalam grid-2*padding
  const pad = Math.max(0, Math.min(grid / 2 - 0.5, value ?? cfg.padding));
  const scale = (grid - pad * 2) / grid;
  const t = (grid - grid * scale) / 2;
  return {
    ...core,
    node: flattenGroups(
      [["g", { transform: `translate(${fmtNum(t, cfg.precision)} ${fmtNum(t, cfg.precision)}) scale(${fmtNum(scale, cfg.precision)})` }, cloneNode(core.node)]],
      cfg.precision,
    ),
  };
}

// ---------- codegen paket (deterministik, dari IconNode saja) ----------

export interface PackageCfg {
  name: string;
  scope: string;
  targets: Target[];
  prefix: string;
  suffix: string;
  defaults: { size: number; strokeWidth: number; color: string };
  license: string;
  repository: string;
  keywords: string[];
}

export interface CodegenIcon extends IconCore {
  id: string;
}

export interface GenFile {
  path: string;
  content: string;
  /** "base64" untuk file biner (gambar paket images); default teks UTF-8. */
  encoding?: "base64";
}

const REACT_CREATE_ICON = `import { createElement } from "react";

const ATTR_MAP = {
  "class": "className",
  "stroke-width": "strokeWidth",
  "stroke-linecap": "strokeLinecap",
  "stroke-linejoin": "strokeLinejoin",
  "stroke-miterlimit": "strokeMiterlimit",
  "stroke-dasharray": "strokeDasharray",
  "stroke-dashoffset": "strokeDashoffset",
  "fill-opacity": "fillOpacity",
  "stroke-opacity": "strokeOpacity",
  "fill-rule": "fillRule",
  "clip-rule": "clipRule",
  "clip-path": "clipPath",
  "stop-color": "stopColor",
  "stop-opacity": "stopOpacity",
};

function renderNode(node, key) {
  const tag = node[0];
  const attrs = node[1] || {};
  const children = node[2] || [];
  const props = { key };
  for (const name of Object.keys(attrs)) {
    props[ATTR_MAP[name] || name] = attrs[name];
  }
  return createElement(tag, props, ...children.map((child, i) => renderNode(child, i)));
}

export function createIcon(name, style, viewBox, node, defaults = {}, themeCss = "") {
  function Icon(props) {
    const {
      size = defaults.size ?? 24,
      color = defaults.color ?? "currentColor",
      strokeWidth = defaults.strokeWidth ?? 2,
      className,
      title,
      ...rest
    } = props || {};
    const root = {
      xmlns: "http://www.w3.org/2000/svg",
      viewBox,
      width: size,
      height: size,
      className,
      ...rest,
    };
    if (style === "stroke") {
      root.fill = "none";
      root.stroke = color;
      root.strokeWidth = strokeWidth;
      root.strokeLinecap = "round";
      root.strokeLinejoin = "round";
    } else if (style === "fill") {
      root.fill = color;
    }
    if (title) {
      root.role = "img";
    } else if (!rest["aria-label"]) {
      root["aria-hidden"] = true;
    }
    const kids = node.map((child, i) => renderNode(child, i));
    if (themeCss) kids.unshift(createElement("style", { key: "theme" }, themeCss));
    if (title) kids.unshift(createElement("title", { key: "title" }, title));
    return createElement("svg", root, ...kids);
  }
  Icon.displayName = name;
  return Icon;
}
`;

const VUE_CREATE_ICON = `import { defineComponent, h } from "vue";

function renderNode(node) {
  const tag = node[0];
  const attrs = node[1] || {};
  const children = node[2] || [];
  return h(tag, { ...attrs }, children.map(renderNode));
}

export function createIcon(name, style, viewBox, node, defaults = {}, themeCss = "") {
  return defineComponent({
    name,
    props: {
      size: { type: [Number, String], default: defaults.size ?? 24 },
      color: { type: String, default: defaults.color ?? "currentColor" },
      strokeWidth: { type: [Number, String], default: defaults.strokeWidth ?? 2 },
      title: { type: String, default: undefined },
    },
    setup(props, { attrs }) {
      return () => {
        const root = {
          xmlns: "http://www.w3.org/2000/svg",
          viewBox,
          width: props.size,
          height: props.size,
          ...attrs,
        };
        if (style === "stroke") {
          root.fill = "none";
          root.stroke = props.color;
          root["stroke-width"] = props.strokeWidth;
          root["stroke-linecap"] = "round";
          root["stroke-linejoin"] = "round";
        } else if (style === "fill") {
          root.fill = props.color;
        }
        if (props.title) {
          root.role = "img";
        } else if (!attrs["aria-label"]) {
          root["aria-hidden"] = "true";
        }
        const kids = node.map(renderNode);
        if (themeCss) kids.unshift(h("style", null, themeCss));
        if (props.title) kids.unshift(h("title", props.title));
        return h("svg", root, kids);
      };
    },
  });
}
`;

const REACT_TYPES = `import type { SVGAttributes } from "react";

export interface IconProps extends SVGAttributes<SVGSVGElement> {
  size?: number | string;
  color?: string;
  strokeWidth?: number | string;
  title?: string;
}
`;

const VUE_TYPES = `import type { DefineComponent } from "vue";

export interface IconProps {
  size?: number | string;
  color?: string;
  strokeWidth?: number | string;
  title?: string;
}

export type IconComponent = DefineComponent<IconProps>;
`;

// ---------- target M2: angular (registry), svelte, web-components ----------
// Angular: pola registry kandidat 1 ADR-013 — satu komponen standalone
// <prefix-icon name="..."> + penyedia ikon eksplisit (tree-shakeable lewat
// impor eksplisit). Keluaran adalah SOURCE TypeScript siap pakai di workspace
// Angular; BUKAN hasil ng-packagr terverifikasi (dicatat di README paket).

export function angularSelector(pkg: PackageCfg): string {
  return `${normalizeKebab(pkg.prefix) || "app"}-icon`;
}

export function webComponentTag(pkg: PackageCfg, iconName: string): string {
  return `${normalizeKebab(pkg.prefix) || "icon"}-${iconName}`;
}

function camelName(name: string): string {
  const p = pascalCase(name);
  return p.charAt(0).toLowerCase() + p.slice(1);
}

const ANGULAR_ICON_DATA = `export type IconNode = [string, Record<string, string | number>, IconNode[]?];

export interface IconData {
  name: string;
  style: "stroke" | "fill" | "multicolor";
  viewBox: string;
  node: IconNode[];
  /** CSS token tema light/dark (--icon-cN) untuk ikon multicolor. */
  themeCss?: string;
}
`;

const ANGULAR_REGISTRY = `import { InjectionToken, type Provider } from "@angular/core";
import type { IconData } from "./icon-data";

export const ICON_REGISTRY = new InjectionToken<ReadonlyMap<string, IconData>>("ICON_REGISTRY");

/** Daftarkan ikon yang dipakai secara eksplisit (tree-shakeable). */
export function provideIcons(...icons: IconData[]): Provider {
  return {
    provide: ICON_REGISTRY,
    useValue: new Map(icons.map((icon) => [icon.name, icon])),
  };
}
`;

function angularComponent(pkg: PackageCfg): string {
  const selector = angularSelector(pkg);
  return `import {
  Component, ElementRef, Inject, Input, Optional,
  type OnChanges, type SimpleChanges,
} from "@angular/core";
import type { IconData, IconNode } from "./icon-data";
import { ICON_REGISTRY } from "./registry";

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Komponen ikon registry: <${selector} name="clock" [size]="32" color="tomato" />
 * Ikon harus didaftarkan lewat provideIcons(...). Tanpa title ikon
 * aria-hidden (dekoratif); title menambah <title> + role="img".
 */
@Component({
  selector: ${JSON.stringify(selector)},
  standalone: true,
  template: "",
  styles: [":host { display: inline-flex; line-height: 0; }"],
})
export class IconComponent implements OnChanges {
  @Input({ required: true }) name!: string;
  @Input() size: number | string = ${JSON.stringify(pkg.defaults.size)};
  @Input() color: string = ${JSON.stringify(pkg.defaults.color)};
  @Input() strokeWidth: number | string = ${JSON.stringify(pkg.defaults.strokeWidth)};
  @Input("class") iconClass?: string;
  @Input() title?: string;

  constructor(
    private host: ElementRef<HTMLElement>,
    @Optional() @Inject(ICON_REGISTRY) private registry: ReadonlyMap<string, IconData> | null,
  ) {}

  ngOnChanges(_changes: SimpleChanges): void {
    this.render();
  }

  private renderNode(node: IconNode): Element {
    const el = document.createElementNS(SVG_NS, node[0]);
    for (const [key, value] of Object.entries(node[1] ?? {})) {
      el.setAttribute(key, String(value));
    }
    for (const child of node[2] ?? []) el.appendChild(this.renderNode(child));
    return el;
  }

  private render(): void {
    const icon = this.registry?.get(this.name);
    const root = this.host.nativeElement;
    root.textContent = "";
    if (!icon) {
      console.warn("[icons] Ikon belum terdaftar di provideIcons(): " + this.name);
      return;
    }
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", icon.viewBox);
    svg.setAttribute("width", String(this.size));
    svg.setAttribute("height", String(this.size));
    if (this.iconClass) svg.setAttribute("class", this.iconClass);
    if (icon.style === "stroke") {
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", this.color);
      svg.setAttribute("stroke-width", String(this.strokeWidth));
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
    } else if (icon.style === "fill") {
      svg.setAttribute("fill", this.color);
    }
    if (this.title) {
      svg.setAttribute("role", "img");
      const titleEl = document.createElementNS(SVG_NS, "title");
      titleEl.textContent = this.title;
      svg.appendChild(titleEl);
    } else {
      svg.setAttribute("aria-hidden", "true");
    }
    if (icon.themeCss) {
      const styleEl = document.createElementNS(SVG_NS, "style");
      styleEl.textContent = icon.themeCss;
      svg.appendChild(styleEl);
    }
    for (const child of icon.node) svg.appendChild(this.renderNode(child));
    root.appendChild(svg);
  }
}
`;
}

const SVELTE_ICON_NODE = `<script>
  import IconNode from "./IconNode.svelte";
  export let node;
  // Warna token tema ditulis var(--icon-cN, ...) dan hanya berlaku lewat
  // style inline (atribut presentasi fill="var(...)" tidak dievaluasi).
  $: attrs = node[1] ?? {};
  $: style = ["fill", "stroke", "stop-color"]
    .filter((k) => typeof attrs[k] === "string" && attrs[k].startsWith("var("))
    .map((k) => k + ":" + attrs[k])
    .join(";");
</script>

<svelte:element this={node[0]} {...attrs} style={style || undefined}>
  {#each node[2] ?? [] as child}
    <IconNode node={child} />
  {/each}
</svelte:element>
`;

function svelteIconFile(pkg: PackageCfg, icon: CodegenIcon, node: IconNode[], tokens: ThemeToken[]): string {
  return `<script>
  import IconNode from "../IconNode.svelte";

  export let size = ${JSON.stringify(pkg.defaults.size)};
  export let color = ${JSON.stringify(pkg.defaults.color)};
  export let strokeWidth = ${JSON.stringify(pkg.defaults.strokeWidth)};
  let className = undefined;
  export { className as class };
  export let title = undefined;
  export let style = undefined;
  const themeVars = ${JSON.stringify(themeVarDefaults(tokens))};

  const iconStyle = ${JSON.stringify(icon.style)};
  const viewBox = ${JSON.stringify(icon.viewBox)};
  const node = ${JSON.stringify(node)};
</script>

<svg
  xmlns="http://www.w3.org/2000/svg"
  {viewBox}
  width={size}
  height={size}
  class={className}
  style={themeVars + (style ?? "") || undefined}
  fill={iconStyle === "stroke" ? "none" : iconStyle === "fill" ? color : undefined}
  stroke={iconStyle === "stroke" ? color : undefined}
  stroke-width={iconStyle === "stroke" ? strokeWidth : undefined}
  stroke-linecap={iconStyle === "stroke" ? "round" : undefined}
  stroke-linejoin={iconStyle === "stroke" ? "round" : undefined}
  role={title ? "img" : undefined}
  aria-hidden={title ? undefined : "true"}
  {...$$restProps}
>
  {#if title}<title>{title}</title>{/if}
  {#each node as child}
    <IconNode node={child} />
  {/each}
</svg>
`;
}

const WC_DEFINE_ICON = `const SVG_NS = "http://www.w3.org/2000/svg";

function renderNode(node) {
  const el = document.createElementNS(SVG_NS, node[0]);
  for (const [key, value] of Object.entries(node[1] || {})) {
    el.setAttribute(key, String(value));
  }
  for (const child of node[2] || []) el.appendChild(renderNode(child));
  return el;
}

/**
 * Daftarkan satu custom element per ikon (shadow DOM, render dari IconNode).
 * Atribut: size, color, stroke-width, title. Tanpa title ikon aria-hidden;
 * title menambah <title> + role="img". themeCss berisi token tema
 * light/dark (--icon-cN) untuk ikon multicolor; variabelnya bisa ditimpa
 * dari CSS halaman karena custom property menembus shadow DOM.
 */
export function defineIcon(tag, style, viewBox, node, defaults = {}, themeCss = "") {
  if (typeof customElements === "undefined" || customElements.get(tag)) return;
  class IconElement extends HTMLElement {
    static get observedAttributes() {
      return ["size", "color", "stroke-width", "title"];
    }
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
    }
    connectedCallback() {
      this.render();
    }
    attributeChangedCallback() {
      if (this.isConnected) this.render();
    }
    render() {
      const size = this.getAttribute("size") ?? defaults.size ?? 24;
      const color = this.getAttribute("color") ?? defaults.color ?? "currentColor";
      const strokeWidth = this.getAttribute("stroke-width") ?? defaults.strokeWidth ?? 2;
      const title = this.getAttribute("title");
      const svg = document.createElementNS(SVG_NS, "svg");
      svg.setAttribute("viewBox", viewBox);
      svg.setAttribute("width", String(size));
      svg.setAttribute("height", String(size));
      svg.setAttribute("style", "display:block");
      if (style === "stroke") {
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", color);
        svg.setAttribute("stroke-width", String(strokeWidth));
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
      } else if (style === "fill") {
        svg.setAttribute("fill", color);
      }
      if (title) {
        svg.setAttribute("role", "img");
        const titleEl = document.createElementNS(SVG_NS, "title");
        titleEl.textContent = title;
        svg.appendChild(titleEl);
      } else {
        svg.setAttribute("aria-hidden", "true");
      }
      if (themeCss) {
        const styleEl = document.createElementNS(SVG_NS, "style");
        styleEl.textContent = themeCss;
        svg.appendChild(styleEl);
      }
      for (const child of node) svg.appendChild(renderNode(child));
      this.shadowRoot.replaceChildren(svg);
    }
  }
  customElements.define(tag, IconElement);
}
`;

const WC_TYPES = `export interface IconElement extends HTMLElement {
  /** Atribut: size, color, stroke-width, title. */
}
`;


function licenseText(pkg: PackageCfg, icons: CodegenIcon[]): string {
  const attribution = icons
    .map((i) => `- ${i.name}: ${i.metadata.license}${i.metadata.source ? ` (sumber: ${i.metadata.source})` : ""}${i.metadata.author ? ` — ${i.metadata.author}` : ""}`)
    .join("\n");
  const head =
    pkg.license.trim().toUpperCase() === "MIT"
      ? `MIT License\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`
      : `Lisensi paket: ${pkg.license || "belum ditentukan"}. Lihat ketentuan lisensi tersebut untuk hak penggunaan.`;
  return `${head}\n\nAtribusi ikon:\n${attribution}\n`;
}

function readmeText(pkg: PackageCfg, target: Target, icons: CodegenIcon[], version: string): string {
  const full = targetPackageName(pkg.name, pkg.scope, target);
  const first = icons[0];
  const comp = first ? componentName(first.name, pkg.prefix, pkg.suffix) : "Heart";
  const usage =
    target === "react"
      ? `\`\`\`tsx\nimport { ${comp} } from ${JSON.stringify(full)};\n\n<${comp} size={32} color="tomato" strokeWidth={2} />\n\`\`\``
      : target === "vue"
        ? `\`\`\`vue\n<script setup>\nimport { ${comp} } from ${JSON.stringify(full)};\n</script>\n\n<template>\n  <${comp} :size="32" color="tomato" :stroke-width="2" />\n</template>\n\`\`\``
        : target === "angular"
          ? `\`\`\`ts\n// app.config.ts\nimport { provideIcons, ${first ? camelName(first.name) + "Icon" : "clockIcon"} } from ${JSON.stringify(full)};\n\nexport const appConfig = { providers: [provideIcons(${first ? camelName(first.name) + "Icon" : "clockIcon"})] };\n\`\`\`\n\n\`\`\`html\n<!-- komponen standalone: impor IconComponent ke komponenmu -->\n<${angularSelector(pkg)} name="${first?.name ?? "clock"}" [size]="32" color="tomato" [strokeWidth]="2" />\n\`\`\`\n\nPola registry (ADR-013 kandidat 1): daftarkan ikon yang akan dipakai lewat \`provideIcons(...)\`; registry membatasi nama ikon yang tersedia saat runtime. Paket ini berisi **source TypeScript** siap pakai di workspace Angular — bukan hasil ng-packagr terverifikasi; untuk publish sebagai library Angular, build source ini dengan ng-packagr di CI kamu.`
          : target === "svelte"
            ? `\`\`\`svelte\n<script>\n  import { ${comp} } from ${JSON.stringify(full)};\n</script>\n\n<${comp} size={32} color="tomato" strokeWidth={2} />\n\`\`\``
            : target === "web-components"
              ? `\`\`\`html\n<script type="module">\n  import ${JSON.stringify(full)}; // mendaftarkan semua elemen\n  // atau impor modul per ikon: import ${JSON.stringify(`${full}/icons/${first?.name ?? "clock"}`)};\n</script>\n\n<${first ? webComponentTag(pkg, first.name) : "icon-clock"} size="32" color="tomato" stroke-width="2"></${first ? webComponentTag(pkg, first.name) : "icon-clock"}>\n\`\`\`\n\nSatu custom element per ikon (shadow DOM, render dari IconNode). Atribut: size, color, stroke-width, title.`
              : target === "static"
          ? "File SVG per ikon ada di folder `svg/`, sprite di `sprite.svg`, manifest di `icons.json`."
          : "Data Iconify ada di `iconify.json` (prefix + icons berisi body SVG).";
  const multi = icons.filter((i) => i.style === "multicolor");
  const themeNote =
    target === "svelte"
      ? "Target Svelte memakai variabel yang sama lewat `light-dark()` pada elemen root, jadi mode mengikuti `color-scheme` halaman (atur `color-scheme: dark` di bawah class `.dark` kamu). Timpa token lewat prop `style`, mis. `style=\"--icon-c1:#ff0000\"`. Class paksa `.icon-theme-light`/`.icon-theme-dark` tidak berlaku di target ini."
      : target === "iconify"
        ? "Body Iconify menyertakan `<style>` + class token; renderer yang membuang `<style>`/class akan menampilkan palet terang bawaan (atribut warna tetap nilai terang). Token hanya bisa ditimpa bila body dirender inline di HTML."
        : target === "static"
          ? "File SVG mandiri dan sprite menyertakan `<style>` token: sebagai `<img>` mode mengikuti `prefers-color-scheme`; inline di HTML juga merespons class `.dark`/`[data-theme=\"dark\"]` dan token bisa ditimpa dari CSS halaman. Sprite eksternal via `<use href>` tidak selalu menerapkan `<style>` di semua browser — inline-kan sprite untuk dukungan penuh."
          : target === "web-components"
            ? "Token dirender di shadow DOM dan merespons `prefers-color-scheme` serta ancestor `.dark`/`[data-theme=\"dark\"]` lewat `:host-context`; variabel `--icon-cN` dari CSS halaman menembus shadow DOM sehingga tetap bisa ditimpa. Class paksa pada elemen: `class=\"icon-theme-dark\"`."
            : "Mode gelap terdeteksi dari `prefers-color-scheme`, class `.dark`, atau `[data-theme=\"dark\"]` pada ancestor; paksa per area dengan class pembungkus `.icon-theme-light`/`.icon-theme-dark`.";
  const themeSection = multi.length
    ? `\n## Tema light/dark\n\nIkon stroke/fill mengikuti \`currentColor\` (prop \`color\`). Ikon multicolor (${multi.length} di paket ini) memakai token CSS variable per warna: \`--icon-c1\`, \`--icon-c2\`, ... dengan nilai bawaan terang dan gelap yang sudah disesuaikan kontrasnya (warna gelap diterangkan untuk latar gelap, warna nyaris-putih digelapkan untuk latar terang). Timpa token dari CSS kamu, mis. \`.dark { --icon-c1: #f5f5f5; }\` — urutan token mengikuti kemunculan pertama warna di ikon. ${themeNote}\n`
    : `\n## Tema light/dark\n\nSemua ikon di paket ini berbasis \`currentColor\`: atur prop \`color\` atau CSS \`color\` pada pembungkus, ikon otomatis mengikuti mode terang/gelap tema kamu.\n`;
  return `# ${full}\n\nPaket ikon v${version}, dibangkitkan oleh Glyffa (generator ${GENERATOR_VERSION}) dari IconNode ternormalisasi.\n\n## Instalasi\n\n\`\`\`bash\nnpm install ${full}\n\`\`\`\n\n## Penggunaan\n\n${usage}\n\n## Props (react/vue/angular/svelte; web-components memakai atribut size/color/stroke-width/title)\n\n| Prop | Tipe | Default | Catatan |\n|---|---|---|---|\n| size | number \\| string | ${pkg.defaults.size} | width & height |\n| color | string | ${JSON.stringify(pkg.defaults.color)} | gaya stroke → stroke, fill → fill; multicolor memakai token tema (lihat bawah) |\n| strokeWidth | number \\| string | ${pkg.defaults.strokeWidth} | hanya gaya stroke |\n| className/class | string | — | diteruskan ke elemen svg |\n| title | string | — | menambah <title> + role="img"; tanpa title ikon aria-hidden (dekoratif) |\n${themeSection}\n## Ikon (${icons.length})\n\n${icons.map((i) => `- \`${i.name}\` (${i.style})`).join("\n")}\n`;
}

function packageJson(pkg: PackageCfg, target: Target, version: string): string {
  const full = targetPackageName(pkg.name, pkg.scope, target);
  const base: Record<string, unknown> = {
    name: full,
    version,
    description: `Paket ikon ${target} dibangkitkan oleh Glyffa.`,
    license: pkg.license || "UNLICENSED",
    keywords: pkg.keywords,
    sideEffects: false,
    files: target === "static" ? ["svg", "sprite.svg", "icons.json", "README.md", "LICENSE", "CHANGELOG.md"]
      : target === "iconify" ? ["iconify.json", "README.md", "LICENSE", "CHANGELOG.md"]
      : target === "angular" || target === "svelte" ? ["src", "README.md", "LICENSE", "CHANGELOG.md"]
      : ["dist", "README.md", "LICENSE", "CHANGELOG.md"],
  };
  if (pkg.repository) base["repository"] = { type: "git", url: pkg.repository };
  if (target === "react" || target === "vue") {
    base["type"] = "module";
    base["main"] = "./dist/esm/index.js";
    base["module"] = "./dist/esm/index.js";
    base["types"] = "./dist/types/index.d.ts";
    base["exports"] = {
      ".": { types: "./dist/types/index.d.ts", import: "./dist/esm/index.js" },
      "./icons/*": { types: "./dist/types/icons/*.d.ts", import: "./dist/esm/icons/*.js" },
      "./package.json": "./package.json",
    };
    base["peerDependencies"] = target === "react" ? { react: ">=18" } : { vue: ">=3.2" };
  }
  if (target === "angular") {
    // Source TypeScript (bukan ng-packagr): konsumen Angular mengompilasinya.
    base["type"] = "module";
    base["main"] = "./src/index.ts";
    base["types"] = "./src/index.ts";
    base["exports"] = {
      ".": { types: "./src/index.ts", import: "./src/index.ts" },
      "./icons/*": { types: "./src/icons/*.ts", import: "./src/icons/*.ts" },
      "./package.json": "./package.json",
    };
    base["peerDependencies"] = { "@angular/core": ">=17" };
  }
  if (target === "svelte") {
    base["type"] = "module";
    base["svelte"] = "./src/index.js";
    base["types"] = "./src/index.d.ts";
    base["exports"] = {
      ".": { types: "./src/index.d.ts", svelte: "./src/index.js", import: "./src/index.js" },
      "./package.json": "./package.json",
    };
    base["peerDependencies"] = { svelte: "^4.0.0 || ^5.0.0" };
  }
  if (target === "web-components") {
    // Registrasi custom element adalah side effect yang disengaja.
    base["sideEffects"] = ["./dist/esm/index.js", "./dist/esm/icons/*.js"];
    base["type"] = "module";
    base["main"] = "./dist/esm/index.js";
    base["module"] = "./dist/esm/index.js";
    base["types"] = "./dist/types/index.d.ts";
    base["exports"] = {
      ".": { types: "./dist/types/index.d.ts", import: "./dist/esm/index.js" },
      "./icons/*": { types: "./dist/types/icons/*.d.ts", import: "./dist/esm/icons/*.js" },
      "./package.json": "./package.json",
    };
  }
  // Urutan kunci stabil: name, version dulu lalu sisanya sesuai penyisipan.
  return `${JSON.stringify(base, null, 2)}\n`;
}

export interface CodegenResult {
  files: GenFile[];
  errors: string[];
}

export function codegenPackage(
  pkg: PackageCfg,
  iconsIn: CodegenIcon[],
  version: string,
  changelog: string,
): CodegenResult {
  const errors: string[] = [];
  const icons = [...iconsIn].sort((a, b) => a.name.localeCompare(b.name));
  const compByIcon = new Map<string, string>();
  const seenComp = new Map<string, string>();
  for (const icon of icons) {
    if (!NAME_RE.test(icon.name)) errors.push(`Nama ikon tidak valid untuk codegen: ${icon.name}`);
    const comp = componentName(icon.name, pkg.prefix, pkg.suffix);
    if (seenComp.has(comp)) errors.push(`Bentrok nama komponen ${comp} (${seenComp.get(comp)} vs ${icon.name}).`);
    seenComp.set(comp, icon.name);
    compByIcon.set(icon.id, comp);
    for (const alias of icon.metadata.aliases) {
      if (!NAME_RE.test(alias)) continue;
      const aliasComp = componentName(alias, pkg.prefix, pkg.suffix);
      if (seenComp.has(aliasComp) && seenComp.get(aliasComp) !== icon.name) {
        errors.push(`Alias ${alias} bentrok nama komponen ${aliasComp}.`);
      }
    }
  }
  if (errors.length) return { files: [], errors };

  const files: GenFile[] = [];
  // Node ter-tema: warna literal multicolor menjadi class token --icon-cN
  // (atribut warna tetap nilai terang sebagai fallback); ikon currentColor
  // tidak berubah. baseNode = node kanonik sebelum token, untuk serialisasi
  // tema auto dan node var() Svelte.
  const prepared = icons.map((icon) => {
    const baseNode = flattenGroups(prefixIds(icon.node, icon.name));
    const themed = themedIcon({ name: icon.name, node: baseNode });
    return { icon, node: themed.node, baseNode, themed };
  });

  for (const target of pkg.targets) {
    const dir = target;
    files.push({ path: `${dir}/package.json`, content: packageJson(pkg, target, version) });
    files.push({ path: `${dir}/README.md`, content: readmeText(pkg, target, icons, version) });
    files.push({ path: `${dir}/LICENSE`, content: licenseText(pkg, icons) });
    files.push({ path: `${dir}/CHANGELOG.md`, content: changelog });

    if (target === "react" || target === "vue") {
      files.push({
        path: `${dir}/dist/esm/createIcon.js`,
        content: target === "react" ? REACT_CREATE_ICON : VUE_CREATE_ICON,
      });
      files.push({
        path: `${dir}/dist/types/index.d.ts`,
        content:
          (target === "react" ? REACT_TYPES : VUE_TYPES) +
          icons
            .map((i) => {
              const comp = compByIcon.get(i.id) ?? "";
              return target === "react"
                ? `export declare const ${comp}: (props: IconProps) => import("react").ReactElement;`
                : `export declare const ${comp}: IconComponent;`;
            })
            .join("\n") +
          "\n" +
          icons
            .flatMap((i) =>
              i.metadata.aliases
                .filter((a) => NAME_RE.test(a))
                .map((a) => {
                  const aliasComp = componentName(a, pkg.prefix, pkg.suffix);
                  const comp = compByIcon.get(i.id) ?? "";
                  return `/** @deprecated Gunakan ${comp}. */\nexport declare const ${aliasComp}: typeof ${comp};`;
                }),
            )
            .join("\n") +
          "\n",
      });
      const indexLines: string[] = [];
      for (const { icon, node, themed } of prepared) {
        const comp = compByIcon.get(icon.id) ?? "";
        const defaults = {
          size: pkg.defaults.size,
          color: pkg.defaults.color,
          strokeWidth: pkg.defaults.strokeWidth,
        };
        files.push({
          path: `${dir}/dist/esm/icons/${icon.name}.js`,
          content:
            `import { createIcon } from "../createIcon.js";\n\n` +
            `export const ${comp} = createIcon(${JSON.stringify(comp)}, ${JSON.stringify(icon.style)}, ${JSON.stringify(icon.viewBox)}, ${JSON.stringify(node)}, ${JSON.stringify(defaults)}, ${JSON.stringify(themed.css)});\n` +
            `export default ${comp};\n`,
        });
        files.push({
          path: `${dir}/dist/types/icons/${icon.name}.d.ts`,
          content:
            target === "react"
              ? `import type { IconProps } from "../index.js";\n\nexport declare const ${comp}: (props: IconProps) => import("react").ReactElement;\nexport default ${comp};\n`
              : `import type { IconComponent } from "../index.js";\n\nexport declare const ${comp}: IconComponent;\nexport default ${comp};\n`,
        });
        indexLines.push(`export { ${comp} } from "./icons/${icon.name}.js";`);
        for (const alias of icon.metadata.aliases) {
          if (!NAME_RE.test(alias)) continue;
          const aliasComp = componentName(alias, pkg.prefix, pkg.suffix);
          if (aliasComp === comp) continue;
          indexLines.push(
            `/** @deprecated Gunakan ${comp}. */\nexport { ${comp} as ${aliasComp} } from "./icons/${icon.name}.js";`,
          );
        }
      }
      files.push({ path: `${dir}/dist/esm/index.js`, content: `${indexLines.join("\n")}\n` });
    }

    if (target === "static") {
      for (const { icon, baseNode } of prepared) {
        files.push({
          path: `${dir}/svg/${icon.name}.svg`,
          content: `${serializeSvg({ ...icon, node: baseNode }, { strokeWidth: pkg.defaults.strokeWidth, theme: "auto" })}\n`,
        });
      }
      const symbols = prepared
        .map(({ icon, node }) => {
          const rootAttrs =
            icon.style === "stroke"
              ? ` fill="none" stroke="currentColor" stroke-width="${fmtNum(pkg.defaults.strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"`
              : icon.style === "fill"
                ? ` fill="currentColor"`
                : "";
          return `<symbol id="${escapeAttr(icon.name)}" viewBox="${escapeAttr(icon.viewBox)}"${rootAttrs}>${serializeChildren(node)}</symbol>`;
        })
        .join("");
      const spriteCss = prepared.map(({ themed }) => themed.css).filter(Boolean).join("");
      files.push({
        path: `${dir}/sprite.svg`,
        content: `<svg xmlns="http://www.w3.org/2000/svg" style="display:none">${spriteCss ? `<style>${spriteCss}</style>` : ""}${symbols}</svg>\n`,
      });
      const manifest = {
        schemaVersion: 1,
        icons: prepared.map(({ icon: i, themed }) => ({
          name: i.name,
          tags: i.metadata.tags,
          categories: i.metadata.categories,
          aliases: i.metadata.aliases,
          style: i.style,
          viewBox: i.viewBox,
          theme: themed.tokens.length
            ? {
                mode: "tokens",
                tokens: themed.tokens.map((t) => ({ name: t.name, light: t.light, dark: t.dark })),
              }
            : { mode: "currentColor" },
        })),
      };
      files.push({ path: `${dir}/icons.json`, content: `${JSON.stringify(manifest, null, 2)}\n` });
    }

    if (target === "iconify") {
      const prefix = normalizeKebab(pkg.name) || "icons";
      const gridOf = (vb: string) => {
        const p = vb.split(/\s+/).map(Number);
        return { w: p[2] ?? 24, h: p[3] ?? 24 };
      };
      const first = icons[0];
      const def = first ? gridOf(first.viewBox) : { w: 24, h: 24 };
      const iconifyIcons: Record<string, unknown> = {};
      for (const { icon, node, themed } of prepared) {
        const { w, h } = gridOf(icon.viewBox);
        const rootAttrs =
          icon.style === "stroke"
            ? ` fill="none" stroke="currentColor" stroke-width="${fmtNum(pkg.defaults.strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"`
            : icon.style === "fill"
              ? ` fill="currentColor"`
              : "";
        const entry: Record<string, unknown> = {
          body: `${themed.css ? `<style>${themed.css}</style>` : ""}<g${rootAttrs}>${serializeChildren(node)}</g>`,
        };
        if (w !== def.w) entry["width"] = w;
        if (h !== def.h) entry["height"] = h;
        iconifyIcons[icon.name] = entry;
      }
      const aliases: Record<string, unknown> = {};
      for (const icon of icons) {
        for (const alias of icon.metadata.aliases) {
          if (NAME_RE.test(alias) && !(alias in iconifyIcons)) aliases[alias] = { parent: icon.name };
        }
      }
      const iconify: Record<string, unknown> = {
        prefix,
        icons: iconifyIcons,
        width: def.w,
        height: def.h,
      };
      if (Object.keys(aliases).length) iconify["aliases"] = aliases;
      files.push({ path: `${dir}/iconify.json`, content: `${JSON.stringify(iconify, null, 2)}\n` });
    }

    if (target === "angular") {
      files.push({ path: `${dir}/src/icon-data.ts`, content: ANGULAR_ICON_DATA });
      files.push({ path: `${dir}/src/registry.ts`, content: ANGULAR_REGISTRY });
      files.push({ path: `${dir}/src/icon.component.ts`, content: angularComponent(pkg) });
      const indexLines = [
        `export { IconComponent } from "./icon.component";`,
        `export { ICON_REGISTRY, provideIcons } from "./registry";`,
        `export type { IconData, IconNode } from "./icon-data";`,
      ];
      for (const { icon, node, themed } of prepared) {
        const dataName = `${camelName(icon.name)}Icon`;
        const data = {
          name: icon.name, style: icon.style, viewBox: icon.viewBox, node,
          ...(themed.css ? { themeCss: themed.css } : {}),
        };
        let content =
          `import type { IconData } from "../icon-data";\n\n` +
          `export const ${dataName}: IconData = ${JSON.stringify(data, null, 2)};\n`;
        for (const alias of icon.metadata.aliases) {
          if (!NAME_RE.test(alias)) continue;
          content += `\n/** @deprecated Gunakan ${dataName}. */\nexport const ${camelName(alias)}Icon: IconData = ${dataName};\n`;
        }
        files.push({ path: `${dir}/src/icons/${icon.name}.ts`, content });
        indexLines.push(`export { ${dataName} } from "./icons/${icon.name}";`);
        for (const alias of icon.metadata.aliases) {
          if (!NAME_RE.test(alias)) continue;
          indexLines.push(
            `/** @deprecated Gunakan ${dataName}. */\nexport { ${camelName(alias)}Icon } from "./icons/${icon.name}";`,
          );
        }
      }
      files.push({ path: `${dir}/src/index.ts`, content: `${indexLines.join("\n")}\n` });
    }

    if (target === "svelte") {
      files.push({ path: `${dir}/src/IconNode.svelte`, content: SVELTE_ICON_NODE });
      const indexLines: string[] = [];
      const typeLines: string[] = [
        `import type { SvelteComponent } from "svelte";`,
        ``,
        `export interface IconProps {`,
        `  size?: number | string;`,
        `  color?: string;`,
        `  strokeWidth?: number | string;`,
        `  class?: string;`,
        `  title?: string;`,
        `  style?: string;`,
        `  [key: string]: unknown;`,
        `}`,
        ``,
      ];
      for (const { icon, baseNode, themed } of prepared) {
        const comp = compByIcon.get(icon.id) ?? "";
        files.push({
          path: `${dir}/src/icons/${comp}.svelte`,
          content: svelteIconFile(pkg, icon, varThemedNode(baseNode, themed.tokens), themed.tokens),
        });
        indexLines.push(`export { default as ${comp} } from "./icons/${comp}.svelte";`);
        typeLines.push(`export declare const ${comp}: typeof SvelteComponent<IconProps>;`);
        for (const alias of icon.metadata.aliases) {
          if (!NAME_RE.test(alias)) continue;
          const aliasComp = componentName(alias, pkg.prefix, pkg.suffix);
          if (aliasComp === comp) continue;
          indexLines.push(
            `/** @deprecated Gunakan ${comp}. */\nexport { default as ${aliasComp} } from "./icons/${comp}.svelte";`,
          );
          typeLines.push(
            `/** @deprecated Gunakan ${comp}. */\nexport declare const ${aliasComp}: typeof ${comp};`,
          );
        }
      }
      files.push({ path: `${dir}/src/index.js`, content: `${indexLines.join("\n")}\n` });
      files.push({ path: `${dir}/src/index.d.ts`, content: `${typeLines.join("\n")}\n` });
    }

    if (target === "web-components") {
      files.push({ path: `${dir}/dist/esm/defineIcon.js`, content: WC_DEFINE_ICON });
      const indexLines: string[] = [];
      const tagMapLines: string[] = [];
      const tags: string[] = [];
      for (const { icon, node, themed } of prepared) {
        const tag = webComponentTag(pkg, icon.name);
        tags.push(tag);
        const defaults = {
          size: pkg.defaults.size, color: pkg.defaults.color, strokeWidth: pkg.defaults.strokeWidth,
        };
        let content =
          `import { defineIcon } from "../defineIcon.js";\n\n` +
          `export const tag = ${JSON.stringify(tag)};\n` +
          `defineIcon(tag, ${JSON.stringify(icon.style)}, ${JSON.stringify(icon.viewBox)}, ${JSON.stringify(node)}, ${JSON.stringify(defaults)}, ${JSON.stringify(themed.shadowCss)});\n`;
        const aliasTags: string[] = [];
        for (const alias of icon.metadata.aliases) {
          if (!NAME_RE.test(alias)) continue;
          const aliasTag = webComponentTag(pkg, alias);
          aliasTags.push(aliasTag);
          content += `/** @deprecated Gunakan <${tag}>. */\ndefineIcon(${JSON.stringify(aliasTag)}, ${JSON.stringify(icon.style)}, ${JSON.stringify(icon.viewBox)}, ${JSON.stringify(node)}, ${JSON.stringify(defaults)}, ${JSON.stringify(themed.shadowCss)});\n`;
        }
        files.push({ path: `${dir}/dist/esm/icons/${icon.name}.js`, content });
        files.push({
          path: `${dir}/dist/types/icons/${icon.name}.d.ts`,
          content:
            `import type { IconElement } from "../index.js";\n\n` +
            `export declare const tag: ${JSON.stringify(tag)};\n\n` +
            `declare global {\n  interface HTMLElementTagNameMap {\n    ${JSON.stringify(tag)}: IconElement;\n` +
            aliasTags.map((t) => `    /** @deprecated Gunakan <${tag}>. */\n    ${JSON.stringify(t)}: IconElement;\n`).join("") +
            `  }\n}\n`,
        });
        indexLines.push(`import "./icons/${icon.name}.js";`);
        tagMapLines.push(`    ${JSON.stringify(tag)}: IconElement;`);
        for (const t of aliasTags) tagMapLines.push(`    ${JSON.stringify(t)}: IconElement;`);
      }
      files.push({
        path: `${dir}/dist/esm/index.js`,
        content: `${indexLines.join("\n")}\n\nexport const iconTags = ${JSON.stringify(tags)};\n`,
      });
      files.push({
        path: `${dir}/dist/types/index.d.ts`,
        content:
          WC_TYPES +
          `\nexport declare const iconTags: string[];\n\ndeclare global {\n  interface HTMLElementTagNameMap {\n${tagMapLines.join("\n")}\n  }\n}\n`,
      });
    }
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, errors: [] };
}

export function manifestHash(files: GenFile[]): string {
  return sha256Hex(files.map((f) => `${f.path}\n${sha256Hex(f.content)}`).join("\n"));
}

// ---------- diff, semver, changelog ----------

export interface SnapshotEntry {
  name: string;
  canonicalHash: string;
  aliases: string[];
}

export type Snapshot = Record<string, SnapshotEntry>;

export interface ReleaseDiff {
  added: string[];
  removed: string[];
  renamed: { from: string; to: string; aliasKept: boolean }[];
  changed: string[];
}

export function diffSnapshots(prev: Snapshot | null, next: Snapshot): ReleaseDiff {
  const diff: ReleaseDiff = { added: [], removed: [], renamed: [], changed: [] };
  if (!prev) {
    diff.added = Object.values(next).map((e) => e.name).sort();
    return diff;
  }
  for (const [id, entry] of Object.entries(next)) {
    const before = prev[id];
    if (!before) diff.added.push(entry.name);
    else if (before.name !== entry.name) {
      diff.renamed.push({ from: before.name, to: entry.name, aliasKept: entry.aliases.includes(before.name) });
    } else if (before.canonicalHash !== entry.canonicalHash) diff.changed.push(entry.name);
  }
  for (const [id, entry] of Object.entries(prev)) {
    if (!(id in next)) diff.removed.push(entry.name);
  }
  diff.added.sort(); diff.removed.sort(); diff.changed.sort();
  diff.renamed.sort((a, b) => a.to.localeCompare(b.to));
  return diff;
}

export type Bump = "major" | "minor" | "patch" | "none";

export function suggestBump(diff: ReleaseDiff, isFirst: boolean): { bump: Bump; reason: string } {
  if (isFirst) return { bump: "minor", reason: "Rilis pertama paket ini." };
  if (diff.removed.length) return { bump: "major", reason: `Ikon dihapus (${diff.removed.join(", ")}) — breaking change.` };
  const renamedNoAlias = diff.renamed.filter((r) => !r.aliasKept);
  if (renamedNoAlias.length) {
    return { bump: "major", reason: `Rename tanpa alias lama (${renamedNoAlias.map((r) => `${r.from} → ${r.to}`).join(", ")}) — breaking change.` };
  }
  if (diff.added.length || diff.renamed.length) {
    const parts: string[] = [];
    if (diff.added.length) parts.push(`ikon ditambah (${diff.added.join(", ")})`);
    if (diff.renamed.length) parts.push(`rename dengan alias (${diff.renamed.map((r) => `${r.from} → ${r.to}`).join(", ")})`);
    return { bump: "minor", reason: `Fitur baru: ${parts.join("; ")}.` };
  }
  if (diff.changed.length) return { bump: "patch", reason: `Hanya ikon berubah (${diff.changed.join(", ")}).` };
  return { bump: "none", reason: "Tidak ada perubahan dari rilis sebelumnya." };
}

export function bumpVersion(prev: string | null, bump: Bump): string {
  if (!prev) return "0.1.0";
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(prev);
  if (!m) return "0.1.0";
  const major = Number(m[1]), minor = Number(m[2]), patch = Number(m[3]);
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export function validSemver(v: string): boolean {
  return /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(v.trim());
}

export function changelogFor(version: string, diff: ReleaseDiff, prevChangelog: string): string {
  const lines: string[] = [`## ${version}`, ""];
  if (diff.added.length) lines.push("### Ditambah", ...diff.added.map((n) => `- \`${n}\``), "");
  if (diff.renamed.length) {
    lines.push("### Diganti nama", ...diff.renamed.map((r) => `- \`${r.from}\` → \`${r.to}\`${r.aliasKept ? " (alias lama dipertahankan, deprecated)" : ""}`), "");
  }
  if (diff.changed.length) lines.push("### Berubah", ...diff.changed.map((n) => `- \`${n}\``), "");
  if (diff.removed.length) lines.push("### Dihapus", ...diff.removed.map((n) => `- \`${n}\``), "");
  if (!diff.added.length && !diff.renamed.length && !diff.changed.length && !diff.removed.length) {
    lines.push("- Tidak ada perubahan ikon.", "");
  }
  const prevBody = prevChangelog.replace(/^# Changelog\s*/i, "").trim();
  return `# Changelog\n\n${lines.join("\n")}${prevBody ? `\n${prevBody}\n` : ""}`;
}

export function ciTemplate(pkg: PackageCfg): string {
  if (!pkg.targets.length) {
    // Paket images: satu paket di root ZIP.
    return `name: Publish images package\n\non:\n  workflow_dispatch:\n  push:\n    tags:\n      - "v*"\n\njobs:\n  publish:\n    runs-on: ubuntu-latest\n    permissions:\n      contents: read\n      id-token: write\n    steps:\n      - uses: actions/checkout@v4\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 20\n          registry-url: https://registry.npmjs.org\n      - name: Publish images\n        run: npm publish --access public\n        env:\n          NODE_AUTH_TOKEN: \${{ secrets.NPM_TOKEN }}\n`;
  }
  const targets = pkg.targets
    .map((t) => `      - name: Publish ${t}\n        working-directory: ${t}\n        run: npm publish --access public\n        env:\n          NODE_AUTH_TOKEN: \${{ secrets.NPM_TOKEN }}`)
    .join("\n");
  return `name: Publish icon packages\n\non:\n  workflow_dispatch:\n  push:\n    tags:\n      - "v*"\n\njobs:\n  publish:\n    runs-on: ubuntu-latest\n    permissions:\n      contents: read\n      id-token: write\n    steps:\n      - uses: actions/checkout@v4\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 20\n          registry-url: https://registry.npmjs.org\n${targets}\n`;
}

// ---------- ZIP (store, deterministik) + baca ZIP impor ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of data) crc = (CRC_TABLE[(crc ^ b) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function zipStore(files: GenFile[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  // Tanggal tetap 1980-01-01 agar ZIP deterministik.
  const dosTime = 0;
  const dosDate = ((1980 - 1980) << 9) | (1 << 5) | 1;
  for (const file of files) {
    const nameBytes = enc.encode(file.path);
    const data = file.encoding === "base64"
      ? Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0))
      : enc.encode(file.content);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8
    local.setUint16(8, 0, true); // store
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), nameBytes, data);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true);
    cen.setUint16(12, dosTime, true);
    cen.setUint16(14, dosDate, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true);
    cen.setUint32(24, data.length, true);
    cen.setUint16(28, nameBytes.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const centralSize = central.reduce((a, c) => a + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const total = all.reduce((a, c) => a + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of all) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

export interface ZipEntry {
  name: string;
  text: string;
}

export async function readZipSvgs(
  buf: ArrayBuffer,
  limits: { maxFiles: number; maxTotalBytes: number; maxFileBytes: number },
): Promise<{ entries: ZipEntry[]; skipped: string[] }> {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  // Cari End of Central Directory
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 22 - 65536); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error("File ZIP tidak valid (end of central directory tidak ditemukan).");
  const count = view.getUint16(eocd + 10, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (count > limits.maxFiles) throw new Error(`ZIP berisi ${count} file, melebihi batas ${limits.maxFiles}.`);
  const entries: ZipEntry[] = [];
  const skipped: string[] = [];
  let total = 0;
  let p = centralOffset;
  const dec = new TextDecoder();
  for (let idx = 0; idx < count; idx++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error("Struktur ZIP tidak valid.");
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const uncompSize = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const name = dec.decode(bytes.slice(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    if (name.includes("..") || name.startsWith("/") || name.includes("\\")) {
      skipped.push(`${name} (path traversal ditolak)`);
      continue;
    }
    if (!/\.svg$/i.test(name)) {
      skipped.push(`${name} (bukan .svg)`);
      continue;
    }
    if (uncompSize > limits.maxFileBytes) {
      skipped.push(`${name} (terlalu besar)`);
      continue;
    }
    total += uncompSize;
    if (total > limits.maxTotalBytes) throw new Error("Total ukuran ZIP terdekompresi melebihi batas (anti zip-bomb).");
    if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error("Struktur ZIP tidak valid (local header).");
    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const comp = bytes.slice(dataStart, dataStart + compSize);
    let data: Uint8Array;
    if (method === 0) {
      data = comp;
    } else if (method === 8) {
      const DS = (globalThis as unknown as { DecompressionStream?: new (format: string) => TransformStream }).DecompressionStream;
      if (!DS) throw new Error("Browser ini tidak mendukung dekompresi ZIP (DecompressionStream). Impor file .svg langsung.");
      const stream = new Blob([comp as unknown as ArrayBuffer]).stream().pipeThrough(new DS("deflate-raw"));
      data = new Uint8Array(await new Response(stream).arrayBuffer());
      if (data.length > limits.maxFileBytes) {
        skipped.push(`${name} (terlalu besar setelah dekompresi)`);
        continue;
      }
    } else {
      skipped.push(`${name} (metode kompresi ${method} tidak didukung)`);
      continue;
    }
    entries.push({ name: name.split("/").pop() ?? name, text: dec.decode(data) });
  }
  return { entries, skipped };
}

// ---------- ikon contoh bawaan (manual, MIT) ----------

export function seedIcons(): IconCore[] {
  const meta = (tags: string[], categories: string[]): IconMeta =>
    emptyMeta({ tags, categories, license: "MIT", source: "manual (contoh bawaan)", author: "Glyffa" });
  const mk = (name: string, node: IconNode[], tags: string[], categories: string[]): IconCore => ({
    name, style: "stroke", viewBox: "0 0 24 24", node, metadata: meta(tags, categories),
  });
  return [
    mk("heart", [["path", { d: "M19.5 12.6 12 20l-7.5-7.4A5 5 0 1 1 12 6.2a5 5 0 1 1 7.5 6.4Z" }]], ["love", "favorite", "like"], ["umum"]),
    mk("clock", [["circle", { cx: 12, cy: 12, r: 9 }], ["path", { d: "M12 7v5l3 3" }]], ["time", "watch"], ["waktu"]),
    mk("arrow-left", [["path", { d: "M19 12H5" }], ["path", { d: "m12 19-7-7 7-7" }]], ["back", "previous"], ["navigasi"]),
    mk("star", [["polygon", { points: "12 3 14.7 8.6 20.8 9.3 16.3 13.5 17.5 19.5 12 16.4 6.5 19.5 7.7 13.5 3.2 9.3 9.3 8.6" }]], ["favorite", "rating"], ["umum"]),
    mk("home", [["path", { d: "m3 10.5 9-7 9 7" }], ["path", { d: "M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5" }], ["path", { d: "M9.5 21v-6h5v6" }]], ["house", "main"], ["navigasi"]),
    mk("search", [["circle", { cx: 11, cy: 11, r: 7 }], ["line", { x1: 21, y1: 21, x2: 16.5, y2: 16.5 }]], ["find", "magnifier"], ["umum"]),
    mk("settings", [
      ["circle", { cx: 12, cy: 12, r: 3.2 }],
      ["path", { d: "M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1" }],
    ], ["gear", "config"], ["umum"]),
    mk("trash", [
      ["path", { d: "M4 7h16" }],
      ["path", { d: "M9.5 7V4.5A.5.5 0 0 1 10 4h4a.5.5 0 0 1 .5.5V7" }],
      ["path", { d: "M6.5 7l1 12.2A1.8 1.8 0 0 0 9.3 21h5.4a1.8 1.8 0 0 0 1.8-1.8L17.5 7" }],
      ["path", { d: "M10 11v6M14 11v6" }],
    ], ["delete", "remove"], ["umum"]),
  ];
}
