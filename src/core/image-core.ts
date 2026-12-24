// Inti pipeline gambar M2 — algoritma piksel murni (analyzer, auto-detect
// slicing, hapus latar flood-fill, tracer vectorize marching-squares) yang
// berjalan sama di browser (Canvas hanya decode/encode) dan server (seed
// contoh + verifikasi). Sesuai IMAGE_PIPELINE.md §1–8 dokumen v3:
// original immutable, raster tetap raster, SVG hanya varian turunan pilihan
// pengguna — tidak pernah membungkus raster base64 dalam <image>.

import {
  GENERATOR_VERSION, fullPackageName, sha256Hex, stableStringify,
  type GenFile, type IconNode, type PackageCfg,
} from "./icon-core";

export type ImageKind = "image" | "source-sheet" | "illustration";
export type AnalysisClass = "photo" | "flat-graphic" | "line-art" | "gradient-3d" | "unknown";
export type Recommendation = "keep-raster" | "try-vector" | "either";

export interface ImageAnalysis {
  class: AnalysisClass;
  confidence: number;
  metrics: {
    dominantColors: number;
    dominantCoverage: number;
    gradientRatio: number;
    flatRatio: number;
    edgeSharpness: number;
    noise: number;
    hasAlpha: boolean;
    transparentRatio: number;
  };
  recommendation: Recommendation;
  vectorEstimate: { paths: number; approxBytes: number };
  reasons: string[];
  analyzedAt: string;
}

export interface ImageVariant {
  kind: "original" | "web" | "web2x" | "thumbnail";
  format: string;
  width: number;
  height: number;
  bytes: number;
  dataUrl: string;
}

export interface ImageRecord {
  id: string;
  name: string;
  kind: ImageKind;
  alt: string;
  decorative: boolean;
  tags: string[];
  categories: string[];
  license: string;
  source: string;
  author: string;
  width: number;
  height: number;
  mime: string;
  variants: ImageVariant[];
  analysis: ImageAnalysis | null;
  sourceAssetId: string | null;
  /** Untuk ilustrasi SVG: hasil sanitizer (IconNode), bukan string mentah. */
  svg: { viewBox: string; node: IconNode[] } | null;
  lint: string[];
  favorite: boolean;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** M3: saran analisis vision (opsional). Hanya saran — tidak mengubah
   *  rekomendasi analyzer lokal tanpa keputusan pengguna. */
  visionSuggestion?: {
    text: string;
    providerName: string;
    model: string;
    at: string;
  } | null;
}

export const MAX_IMAGE_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGE_DIMENSION = 8192;
export const MAX_IMAGE_PIXELS = 40_000_000;
/** Batas total dataUrl tersimpan per aset (original + varian) di DB Space. */
export const MAX_STORED_CHARS = 14_000_000;

// ---------- util piksel ----------

export interface Pixels { data: Uint8ClampedArray; width: number; height: number }

export function downscalePixels(src: Pixels, maxDim: number): Pixels {
  const scale = Math.min(1, maxDim / Math.max(src.width, src.height));
  if (scale >= 1) return src;
  const w = Math.max(1, Math.round(src.width * scale));
  const h = Math.max(1, Math.round(src.height * scale));
  const out = new Uint8ClampedArray(w * h * 4);
  const stepX = src.width / w;
  const stepY = src.height / h;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Rata-rata kotak sederhana (box sampling) agar metrik stabil.
      const x0 = Math.floor(x * stepX), x1 = Math.max(x0 + 1, Math.floor((x + 1) * stepX));
      const y0 = Math.floor(y * stepY), y1 = Math.max(y0 + 1, Math.floor((y + 1) * stepY));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * src.width + xx) * 4;
          r += src.data[i] ?? 0; g += src.data[i + 1] ?? 0;
          b += src.data[i + 2] ?? 0; a += src.data[i + 3] ?? 0; n++;
        }
      }
      const o = (y * w + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
    }
  }
  return { data: out, width: w, height: h };
}

function colorDist(
  data: Uint8ClampedArray, i: number, j: number,
): number {
  const dr = (data[i] ?? 0) - (data[j] ?? 0);
  const dg = (data[i + 1] ?? 0) - (data[j + 1] ?? 0);
  const db = (data[i + 2] ?? 0) - (data[j + 2] ?? 0);
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

// ---------- Analyzer (§4) ----------

export function analyzeImage(srcIn: Pixels): ImageAnalysis {
  const src = downscalePixels(srcIn, 256);
  const { data, width: w, height: h } = src;
  const total = w * h;
  let transparent = 0;
  let opaque = 0;
  const bins = new Map<number, number>();
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    const a = data[i + 3] ?? 0;
    if (a < 16) { transparent++; continue; }
    opaque++;
    const key = (((data[i] ?? 0) >> 4) << 8) | (((data[i + 1] ?? 0) >> 4) << 4) | ((data[i + 2] ?? 0) >> 4);
    bins.set(key, (bins.get(key) ?? 0) + 1);
  }
  const sortedBins = [...bins.values()].sort((a, b) => b - a);
  const significant = sortedBins.filter((c) => c >= Math.max(2, opaque * 0.0004));
  const distinctBins = bins.size;
  const dominantColors = significant.length;
  const topCoverage = opaque
    ? significant.slice(0, 8).reduce((s, c) => s + c, 0) / opaque
    : 0;

  let flatPairs = 0, gradPairs = 0, edgePairs = 0, pairs = 0;
  let noiseSum = 0, noiseN = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if ((data[i + 3] ?? 0) < 16) continue;
      if (x + 1 < w && (data[i + 7] ?? 0) >= 16) {
        const d = colorDist(data, i, i + 4);
        pairs++;
        if (d <= 2) flatPairs++;
        else if (d <= 42) gradPairs++;
        else edgePairs++;
      }
      if (y + 1 < h && (data[i + w * 4 + 3] ?? 0) >= 16) {
        const d = colorDist(data, i, i + w * 4);
        pairs++;
        if (d <= 2) flatPairs++;
        else if (d <= 42) gradPairs++;
        else edgePairs++;
      }
      if (x > 0 && y > 0 && x + 1 < w && y + 1 < h) {
        const avg = ((data[i - 4] ?? 0) + (data[i + 4] ?? 0) + (data[i - w * 4] ?? 0) + (data[i + w * 4] ?? 0)) / 4;
        noiseSum += Math.abs((data[i] ?? 0) - avg);
        noiseN++;
      }
    }
  }
  const flatRatio = pairs ? flatPairs / pairs : 1;
  const gradientRatio = pairs ? gradPairs / pairs : 0;
  const edgeRatio = pairs ? edgePairs / pairs : 0;
  const edgeSharpness = Math.min(1, edgeRatio * 6);
  const noise = noiseN ? Math.min(1, (noiseSum / noiseN) / 48) : 0;
  const transparentRatio = total ? transparent / total : 0;
  const hasAlpha = transparent > 0;

  // Estimasi vektor: wilayah ≈ tepi keras + warna; byte ≈ path * titik rata-rata.
  const estPaths = Math.max(
    dominantColors,
    Math.round(edgePairs / 14 + dominantColors * 2 + gradientRatio * 900),
  );
  const estBytes = Math.round(estPaths * 110 + 400);

  let cls: AnalysisClass = "unknown";
  let confidence = 0.5;
  const reasons: string[] = [];
  if (dominantColors <= 3 && flatRatio > 0.9 && edgeSharpness > 0.25) {
    cls = "line-art"; confidence = 0.85;
    reasons.push(`Hanya ${dominantColors} warna dominan dengan tepi tajam — khas line-art.`);
  } else if (dominantColors <= 24 && gradientRatio < 0.1 && flatRatio > 0.82) {
    cls = "flat-graphic"; confidence = 0.82;
    reasons.push(`${dominantColors} warna dominan dan ${Math.round(flatRatio * 100)}% area warna datar.`);
  } else if ((distinctBins > 700 && noise > 0.18) || (dominantColors > 140 && edgeRatio > 0.16)) {
    cls = "photo"; confidence = 0.8;
    reasons.push(`Sangat banyak warna (${dominantColors}) dengan detail/noise tinggi — khas foto.`);
  } else if (dominantColors > 40 && noise <= 0.18 && edgeRatio < 0.08) {
    cls = "gradient-3d"; confidence = 0.74;
    reasons.push(`Banyak warna antara (${dominantColors} warna dominan, gradasi ${Math.round(gradientRatio * 100)}%) dengan permukaan halus — khas render 3D/gradasi.`);
  } else if (dominantColors <= 64 && flatRatio > 0.7) {
    cls = "flat-graphic"; confidence = 0.62;
    reasons.push(`Cukup datar (${Math.round(flatRatio * 100)}% area datar, ${dominantColors} warna).`);
  } else {
    cls = "unknown"; confidence = 0.45;
    reasons.push("Karakter gambar campuran; analyzer tidak yakin mengklasifikasikan.");
  }
  if (hasAlpha) reasons.push(`Ada alpha: ${Math.round(transparentRatio * 100)}% area transparan.`);
  reasons.push(`Estimasi vektor ≈ ${estPaths} path / ${Math.round(estBytes / 1024)} KB SVG.`);

  let recommendation: Recommendation;
  if (cls === "photo" || cls === "gradient-3d") {
    recommendation = "keep-raster";
    reasons.push("Rekomendasi keep-raster: hasil vektor cenderung besar dan kehilangan gradasi.");
  } else if ((cls === "flat-graphic" || cls === "line-art") && estBytes < 160_000) {
    recommendation = "try-vector";
    reasons.push("Rekomendasi try-vector: warna datar sedikit, SVG diperkirakan ringkas.");
  } else {
    recommendation = "either";
    reasons.push("Rekomendasi either: bandingkan hasil vectorize sebelum memutuskan.");
  }

  return {
    class: cls,
    confidence,
    metrics: {
      dominantColors,
      dominantCoverage: Math.round(topCoverage * 1000) / 1000,
      gradientRatio: Math.round(gradientRatio * 1000) / 1000,
      flatRatio: Math.round(flatRatio * 1000) / 1000,
      edgeSharpness: Math.round(edgeSharpness * 1000) / 1000,
      noise: Math.round(noise * 1000) / 1000,
      hasAlpha,
      transparentRatio: Math.round(transparentRatio * 1000) / 1000,
    },
    recommendation,
    vectorEstimate: { paths: estPaths, approxBytes: estBytes },
    reasons,
    analyzedAt: new Date().toISOString(),
  };
}

// ---------- kuantisasi warna (median-cut sederhana) ----------

export interface Rgb { r: number; g: number; b: number }

export function quantizeColors(src: Pixels, maxColors: number, ignoreTransparent = true): Rgb[] {
  const samples: Rgb[] = [];
  const step = Math.max(1, Math.floor((src.width * src.height) / 60000));
  for (let p = 0; p < src.width * src.height; p += step) {
    const i = p * 4;
    if (ignoreTransparent && (src.data[i + 3] ?? 0) < 128) continue;
    samples.push({ r: src.data[i] ?? 0, g: src.data[i + 1] ?? 0, b: src.data[i + 2] ?? 0 });
  }
  if (!samples.length) return [{ r: 0, g: 0, b: 0 }];
  // Gambar flat: warna persis mendominasi — palet popularitas menjaga warna asli
  // (median-cut akan merata-ratakan warna flat yang berbeda jadi warna campuran).
  const hist = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (const c of samples) {
    const key = ((c.r >> 3) << 10) | ((c.g >> 3) << 5) | (c.b >> 3);
    const e = hist.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    e.n++; e.r += c.r; e.g += c.g; e.b += c.b;
    hist.set(key, e);
  }
  const ranked = [...hist.values()].sort((a, b) => b.n - a.n);
  const topCover = ranked.slice(0, maxColors).reduce((sum, e) => sum + e.n, 0) / samples.length;
  if (topCover > 0.72) {
    const picked: Rgb[] = [];
    for (const minDist of [28, 14, 0]) {
      for (const e of ranked) {
        if (picked.length >= maxColors) break;
        const c = { r: Math.round(e.r / e.n), g: Math.round(e.g / e.n), b: Math.round(e.b / e.n) };
        if (picked.every((q) => Math.hypot(q.r - c.r, q.g - c.g, q.b - c.b) > minDist)) picked.push(c);
      }
      if (picked.length >= Math.min(maxColors, ranked.length)) break;
    }
    return picked;
  }
  interface Box { items: Rgb[] }
  const boxes: Box[] = [{ items: samples }];
  while (boxes.length < maxColors) {
    let bestIdx = -1, bestRange = 0, bestChannel: "r" | "g" | "b" = "r";
    boxes.forEach((box, idx) => {
      if (box.items.length < 2) return;
      for (const ch of ["r", "g", "b"] as const) {
        let mn = 255, mx = 0;
        for (const c of box.items) { mn = Math.min(mn, c[ch]); mx = Math.max(mx, c[ch]); }
        const range = (mx - mn) * Math.min(1, box.items.length / 400);
        if (range > bestRange) { bestRange = range; bestIdx = idx; bestChannel = ch; }
      }
    });
    if (bestIdx < 0 || bestRange < 4) break;
    const box = boxes[bestIdx];
    if (!box) break;
    const sorted = [...box.items].sort((a, b) => a[bestChannel] - b[bestChannel]);
    const mid = Math.floor(sorted.length / 2);
    boxes.splice(bestIdx, 1, { items: sorted.slice(0, mid) }, { items: sorted.slice(mid) });
  }
  return boxes.map((box) => {
    const n = Math.max(1, box.items.length);
    return {
      r: Math.round(box.items.reduce((s, c) => s + c.r, 0) / n),
      g: Math.round(box.items.reduce((s, c) => s + c.g, 0) / n),
      b: Math.round(box.items.reduce((s, c) => s + c.b, 0) / n),
    };
  });
}

export function rgbHex(c: Rgb): string {
  const p = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${p(c.r)}${p(c.g)}${p(c.b)}`;
}

// ---------- hapus latar polos (§6) ----------

export function estimateBorderColor(src: Pixels): Rgb {
  const { data, width: w, height: h } = src;
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  const push = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    if ((data[i + 3] ?? 0) < 16) return;
    rs.push(data[i] ?? 0); gs.push(data[i + 1] ?? 0); bs.push(data[i + 2] ?? 0);
  };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  const median = (arr: number[]) => {
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)] ?? 255;
  };
  return { r: median(rs), g: median(gs), b: median(bs) };
}

export interface BgRemoveOpts {
  tolerance: number; // jarak warna ke latar (0–160)
  feather: number; // lebar transisi alpha di luar toleransi (0–80)
  keepShadow: boolean;
  deSpill: boolean;
}

export function removePlainBackground(src: Pixels, opts: BgRemoveOpts): Pixels {
  const { width: w, height: h } = src;
  const data = new Uint8ClampedArray(src.data);
  const bg = estimateBorderColor(src);
  const dist = (i: number) => {
    const dr = (src.data[i] ?? 0) - bg.r;
    const dg = (src.data[i + 1] ?? 0) - bg.g;
    const db = (src.data[i + 2] ?? 0) - bg.b;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  };
  // Flood-fill dari tepi: hanya wilayah latar yang terhubung ke tepi.
  const reach = opts.tolerance + opts.feather;
  const visited = new Uint8Array(w * h);
  const stack: number[] = [];
  const seed = (x: number, y: number) => {
    const p = y * w + x;
    if (!visited[p] && dist(p * 4) <= reach) { visited[p] = 1; stack.push(p); }
  };
  for (let x = 0; x < w; x++) { seed(x, 0); seed(x, h - 1); }
  for (let y = 0; y < h; y++) { seed(0, y); seed(w - 1, y); }
  while (stack.length) {
    const p = stack.pop() ?? 0;
    const x = p % w, y = Math.floor(p / w);
    const neigh = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as const;
    for (const [nx, ny] of neigh) {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const np = ny * w + nx;
      if (!visited[np] && dist(np * 4) <= reach) { visited[np] = 1; stack.push(np); }
    }
  }
  const bgLum = 0.2126 * bg.r + 0.7152 * bg.g + 0.0722 * bg.b;
  for (let p = 0; p < w * h; p++) {
    if (!visited[p]) continue;
    const i = p * 4;
    const d = dist(i);
    const r = src.data[i] ?? 0, g = src.data[i + 1] ?? 0, b = src.data[i + 2] ?? 0;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const saturation = Math.max(r, g, b) - Math.min(r, g, b);
    if (opts.keepShadow && saturation < 22 && lum < bgLum - 14 && d > opts.tolerance * 0.45) {
      // Bayangan lembut dipertahankan sebagai hitam semi-transparan.
      const a = Math.max(0, Math.min(0.85, (bgLum - lum) / Math.max(1, bgLum)));
      data[i] = 0; data[i + 1] = 0; data[i + 2] = 0;
      data[i + 3] = Math.round(a * 255);
      continue;
    }
    let alpha = 0;
    if (d > opts.tolerance) {
      alpha = opts.feather > 0 ? Math.min(1, (d - opts.tolerance) / opts.feather) : 1;
    }
    if (opts.deSpill && alpha > 0 && alpha < 1) {
      // Unmix terhadap warna latar agar tepi tidak membawa warna latar.
      const un = (c: number, bgc: number) =>
        Math.max(0, Math.min(255, Math.round((c - (1 - alpha) * bgc) / alpha)));
      data[i] = un(r, bg.r); data[i + 1] = un(g, bg.g); data[i + 2] = un(b, bg.b);
    }
    data[i + 3] = Math.round(alpha * (src.data[i + 3] ?? 255));
  }
  return { data, width: w, height: h };
}

export function alphaBounds(src: Pixels, threshold = 8): { x: number; y: number; w: number; h: number } | null {
  let minX = src.width, minY = src.height, maxX = -1, maxY = -1;
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      if ((src.data[(y * src.width + x) * 4 + 3] ?? 0) > threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

export function cropPixels(
  src: Pixels, box: { x: number; y: number; w: number; h: number }, padding = 0,
): Pixels {
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(src.width, Math.ceil(box.x + box.w));
  const y1 = Math.min(src.height, Math.ceil(box.y + box.h));
  const w = Math.max(1, x1 - x0) + padding * 2;
  const h = Math.max(1, y1 - y0) + padding * 2;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const si = (y * src.width + x) * 4;
      const oi = ((y - y0 + padding) * w + (x - x0 + padding)) * 4;
      out[oi] = src.data[si] ?? 0;
      out[oi + 1] = src.data[si + 1] ?? 0;
      out[oi + 2] = src.data[si + 2] ?? 0;
      out[oi + 3] = src.data[si + 3] ?? 0;
    }
  }
  return { data: out, width: w, height: h };
}

// ---------- slicing auto-detect (§5) ----------

export interface SliceBox { x: number; y: number; w: number; h: number }

export function gridBoxes(
  width: number, height: number, rows: number, cols: number, margin: number, gutter: number,
): SliceBox[] {
  const boxes: SliceBox[] = [];
  const cellW = (width - margin * 2 - gutter * (cols - 1)) / cols;
  const cellH = (height - margin * 2 - gutter * (rows - 1)) / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      boxes.push({
        x: Math.round(margin + c * (cellW + gutter)),
        y: Math.round(margin + r * (cellH + gutter)),
        w: Math.round(cellW),
        h: Math.round(cellH),
      });
    }
  }
  return boxes;
}

export function autoDetectBoxes(srcIn: Pixels, tolerance = 36): SliceBox[] {
  const scale = Math.min(1, 640 / Math.max(srcIn.width, srcIn.height));
  const src = downscalePixels(srcIn, 640);
  const { data, width: w, height: h } = src;
  const bg = estimateBorderColor(src);
  const mask = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    if ((data[i + 3] ?? 0) < 16) continue;
    const dr = (data[i] ?? 0) - bg.r, dg = (data[i + 1] ?? 0) - bg.g, db = (data[i + 2] ?? 0) - bg.b;
    if (Math.sqrt(dr * dr + dg * dg + db * db) > tolerance) mask[p] = 1;
  }
  // Komponen terhubung (BFS 4-arah).
  const seen = new Uint8Array(w * h);
  interface Comp { box: SliceBox; area: number }
  const comps: Comp[] = [];
  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || seen[start]) continue;
    let minX = w, minY = h, maxX = 0, maxY = 0, area = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const p = stack.pop() ?? 0;
      const x = p % w, y = Math.floor(p / w);
      area++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const neigh = [p + 1, p - 1, p + w, p - w];
      const nx = [x + 1, x - 1, x, x];
      for (let k = 0; k < 4; k++) {
        const np = neigh[k] ?? -1;
        if (np < 0 || np >= w * h || (nx[k] ?? -1) < 0 || (nx[k] ?? 0) >= w) continue;
        if (mask[np] && !seen[np]) { seen[np] = 1; stack.push(np); }
      }
    }
    comps.push({ box: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }, area });
  }
  const minArea = Math.max(12, w * h * 0.0004);
  let boxes = comps.filter((c) => c.area >= minArea).map((c) => c.box);
  // Gabungkan kotak yang tumpang tindih / sangat berdekatan (fragmen satu objek).
  const gap = Math.max(3, Math.round(Math.min(w, h) * 0.012));
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        if (!a || !b) continue;
        const overlapX = a.x - gap < b.x + b.w && b.x - gap < a.x + a.w;
        const overlapY = a.y - gap < b.y + b.h && b.y - gap < a.y + a.h;
        if (overlapX && overlapY) {
          const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
          boxes[i] = {
            x, y,
            w: Math.max(a.x + a.w, b.x + b.w) - x,
            h: Math.max(a.y + a.h, b.y + b.h) - y,
          };
          boxes.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  // Urut baca: kelompokkan per baris (toleransi setengah tinggi median).
  const heights = boxes.map((b) => b.h).sort((a, b) => a - b);
  const medH = heights[Math.floor(heights.length / 2)] ?? 40;
  boxes.sort((a, b) => {
    const rowA = Math.round(a.y / Math.max(8, medH * 0.7));
    const rowB = Math.round(b.y / Math.max(8, medH * 0.7));
    return rowA !== rowB ? rowA - rowB : a.x - b.x;
  });
  // Skala kembali ke ukuran asli.
  const inv = scale > 0 ? 1 / scale : 1;
  return boxes.map((b) => ({
    x: Math.max(0, Math.round(b.x * inv)),
    y: Math.max(0, Math.round(b.y * inv)),
    w: Math.min(srcIn.width, Math.round(b.w * inv)),
    h: Math.min(srcIn.height, Math.round(b.h * inv)),
  }));
}

// ---------- vectorize (§7): kuantisasi → kontur marching-squares ----------

export interface VectorizeOpts {
  colors: number; // 2–32
  detail: number; // 1–10 → lebar kerja 96–512
  smoothing: number; // 0–5 → epsilon simplifikasi
  removeBackground: boolean;
}

export interface VectorizeResult {
  viewBox: string;
  node: IconNode[];
  pathCount: number;
  palette: string[];
  mono: boolean;
  width: number;
  height: number;
}

function simplifyPoints(pts: { x: number; y: number }[], epsilon: number): { x: number; y: number }[] {
  if (pts.length < 4 || epsilon <= 0) return pts;
  // Douglas–Peucker pada poligon tertutup: pecah di titik terjauh dari pts[0].
  const keep = new Uint8Array(pts.length);
  const run = (from: number, to: number) => {
    const stack: [number, number][] = [[from, to]];
    keep[from] = 1; keep[to] = 1;
    while (stack.length) {
      const [a, b] = stack.pop() ?? [0, 0];
      const pa = pts[a], pb = pts[b];
      if (!pa || !pb || b - a < 2) continue;
      const dx = pb.x - pa.x, dy = pb.y - pa.y;
      const len = Math.hypot(dx, dy) || 1;
      let maxD = 0, maxI = -1;
      for (let i = a + 1; i < b; i++) {
        const p = pts[i];
        if (!p) continue;
        const d = Math.abs(dy * p.x - dx * p.y + pb.x * pa.y - pb.y * pa.x) / len;
        if (d > maxD) { maxD = d; maxI = i; }
      }
      if (maxI > 0 && maxD > epsilon) {
        keep[maxI] = 1;
        stack.push([a, maxI], [maxI, b]);
      }
    }
  };
  let far = 0, farD = -1;
  const p0 = pts[0] ?? { x: 0, y: 0 };
  pts.forEach((p, i) => {
    const d = Math.hypot(p.x - p0.x, p.y - p0.y);
    if (d > farD) { farD = d; far = i; }
  });
  run(0, far);
  run(far, pts.length - 1);
  const out = pts.filter((_, i) => keep[i]);
  return out.length >= 3 ? out : pts;
}

/** Kontur poligon dari mask biner: rantai tepi sel (mask di sisi kanan arah jalan). */
function maskContours(mask: Uint8Array, w: number, h: number): { x: number; y: number }[][] {
  // Tepi berarah pada kisi (w+1)×(h+1). Kunci titik = y*(w+1)+x.
  const edges = new Map<number, number[]>();
  const addEdge = (x1: number, y1: number, x2: number, y2: number) => {
    const k = y1 * (w + 1) + x1;
    const arr = edges.get(k) ?? [];
    arr.push(y2 * (w + 1) + x2);
    edges.set(k, arr);
  };
  const at = (x: number, y: number) =>
    x < 0 || y < 0 || x >= w || y >= h ? 0 : (mask[y * w + x] ?? 0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!at(x, y)) continue;
      if (!at(x, y - 1)) addEdge(x, y, x + 1, y); // atas: jalan ke kanan
      if (!at(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1); // kanan: ke bawah
      if (!at(x, y + 1)) addEdge(x + 1, y + 1, x, y + 1); // bawah: ke kiri
      if (!at(x - 1, y)) addEdge(x, y + 1, x, y); // kiri: ke atas
    }
  }
  const loops: { x: number; y: number }[][] = [];
  const used = new Set<string>();
  for (const [start, ends] of edges) {
    for (const firstEnd of ends) {
      const firstKey = `${start}>${firstEnd}`;
      if (used.has(firstKey)) continue;
      const loop: { x: number; y: number }[] = [];
      let cur = start;
      let next = firstEnd;
      let guard = 0;
      while (guard++ < (w + 1) * (h + 1) * 2) {
        used.add(`${cur}>${next}`);
        loop.push({ x: cur % (w + 1), y: Math.floor(cur / (w + 1)) });
        cur = next;
        if (cur === start) break;
        const candidates = (edges.get(cur) ?? []).filter((e) => !used.has(`${cur}>${e}`));
        if (!candidates.length) break;
        // Di persimpangan (sudut diagonal), pilih belokan paling kanan agar
        // kontur tidak menyilang: arah datang → prioritas kanan, lurus, kiri.
        const prev = loop[loop.length - 1] ?? { x: 0, y: 0 };
        const cx = cur % (w + 1), cy = Math.floor(cur / (w + 1));
        const dx = Math.sign(cx - prev.x), dy = Math.sign(cy - prev.y);
        const rank = (e: number) => {
          const ex = Math.sign((e % (w + 1)) - cx);
          const ey = Math.sign(Math.floor(e / (w + 1)) - cy);
          if (ex === -dy && ey === dx) return 0; // kanan (y ke bawah)
          if (ex === dx && ey === dy) return 1; // lurus
          if (ex === dy && ey === -dx) return 2; // kiri
          return 3;
        };
        candidates.sort((a, b) => rank(a) - rank(b));
        next = candidates[0] ?? cur;
      }
      if (loop.length >= 4) loops.push(loop);
    }
  }
  return loops;
}

const fmtCoord = (n: number) => {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
};

export function vectorizeImage(srcIn: Pixels, opts: VectorizeOpts): VectorizeResult {
  const workDim = Math.round(96 + (Math.max(1, Math.min(10, opts.detail)) - 1) * (416 / 9));
  let src = downscalePixels(srcIn, workDim);
  if (opts.removeBackground) {
    src = removePlainBackground(src, { tolerance: 42, feather: 18, keepShadow: false, deSpill: true });
  }
  const palette = quantizeColors(src, Math.max(2, Math.min(32, opts.colors)));
  const { width: w, height: h, data } = src;
  // Penugasan warna terdekat dengan cache bin 5-bit.
  const cache = new Map<number, number>();
  const assign = new Int16Array(w * h).fill(-1);
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    if ((data[i + 3] ?? 0) < 128) continue;
    const r = data[i] ?? 0, g = data[i + 1] ?? 0, b = data[i + 2] ?? 0;
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let best = cache.get(key);
    if (best === undefined) {
      best = 0;
      let bestD = Infinity;
      palette.forEach((c, idx) => {
        const d = (r - c.r) ** 2 + (g - c.g) ** 2 + (b - c.b) ** 2;
        if (d < bestD) { bestD = d; best = idx; }
      });
      cache.set(key, best);
    }
    assign[p] = best;
  }
  const usedColors = [...new Set([...assign].filter((v) => v >= 0))];
  const mono = usedColors.length <= 1;
  const epsilon = 0.4 + opts.smoothing * 0.55;
  const node: IconNode[] = [];
  let pathCount = 0;
  // Warna latar (paling banyak menyentuh tepi) digambar pertama.
  const borderCount = new Map<number, number>();
  for (let x = 0; x < w; x++) {
    for (const p of [x, (h - 1) * w + x]) {
      const v = assign[p] ?? -1;
      if (v >= 0) borderCount.set(v, (borderCount.get(v) ?? 0) + 1);
    }
  }
  const order = [...usedColors].sort(
    (a, b) => (borderCount.get(b) ?? 0) - (borderCount.get(a) ?? 0),
  );
  for (const colorIdx of order) {
    const mask = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) if (assign[p] === colorIdx) mask[p] = 1;
    const loops = maskContours(mask, w, h)
      .map((loop) => {
        // Buang titik kolinear dulu agar simplifikasi ringan.
        const pts: { x: number; y: number }[] = [];
        for (let i = 0; i < loop.length; i++) {
          const prev = loop[(i - 1 + loop.length) % loop.length] ?? { x: 0, y: 0 };
          const cur = loop[i] ?? { x: 0, y: 0 };
          const next = loop[(i + 1) % loop.length] ?? { x: 0, y: 0 };
          if ((cur.x - prev.x) * (next.y - cur.y) !== (cur.y - prev.y) * (next.x - cur.x)) pts.push(cur);
        }
        return simplifyPoints(pts.length >= 3 ? pts : loop, epsilon);
      })
      .filter((pts) => {
        if (pts.length < 3) return false;
        let area = 0;
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i] ?? { x: 0, y: 0 };
          const b = pts[(i + 1) % pts.length] ?? { x: 0, y: 0 };
          area += a.x * b.y - b.x * a.y;
        }
        return Math.abs(area) / 2 >= 5;
      });
    if (!loops.length) continue;
    const d = loops
      .map((pts) => `M${pts.map((p) => `${fmtCoord(p.x)} ${fmtCoord(p.y)}`).join("L")}Z`)
      .join("");
    const color = palette[colorIdx] ?? { r: 0, g: 0, b: 0 };
    node.push(["path", { d, fill: mono ? "currentColor" : rgbHex(color), "fill-rule": "evenodd" }]);
    pathCount += loops.length;
  }
  return {
    viewBox: `0 0 ${w} ${h}`,
    node,
    pathCount,
    palette: usedColors.map((i) => rgbHex(palette[i] ?? { r: 0, g: 0, b: 0 })),
    mono,
    width: w,
    height: h,
  };
}

// ---------- PNG encoder murni (deflate fixed-Huffman) untuk seed contoh ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32Bytes(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of data) crc = (CRC_TABLE[(crc ^ b) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(data: Uint8Array): number {
  let a = 1, b = 0;
  for (const byte of data) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

const LENGTH_CODES: [number, number][] = [
  [3, 0], [4, 0], [5, 0], [6, 0], [7, 0], [8, 0], [9, 0], [10, 0],
  [11, 1], [13, 1], [15, 1], [17, 1], [19, 2], [23, 2], [27, 2], [31, 2],
  [35, 3], [43, 3], [51, 3], [59, 3], [67, 4], [83, 4], [99, 4], [115, 4],
  [131, 5], [163, 5], [195, 5], [227, 5], [258, 0],
];
const DIST_CODES: [number, number][] = [
  [1, 0], [2, 0], [3, 0], [4, 0], [5, 1], [7, 1], [9, 2], [13, 2],
  [17, 3], [25, 3], [33, 4], [49, 4], [65, 5], [97, 5], [129, 6], [193, 6],
  [257, 7], [385, 7], [513, 8], [769, 8], [1025, 9], [1537, 9],
  [2049, 10], [3073, 10], [4097, 11], [6145, 11], [8193, 12], [12289, 12],
  [16385, 13], [24577, 13],
];

function deflateFixed(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let bitBuf = 0, bitLen = 0;
  const writeBits = (value: number, len: number) => {
    bitBuf |= value << bitLen;
    bitLen += len;
    while (bitLen >= 8) {
      out.push(bitBuf & 0xff);
      bitBuf >>>= 8;
      bitLen -= 8;
    }
  };
  const writeCode = (code: number, len: number) => {
    // Kode Huffman ditulis MSB-first: balik bit.
    let rev = 0;
    for (let i = 0; i < len; i++) rev = (rev << 1) | ((code >> i) & 1);
    writeBits(rev, len);
  };
  const litCode = (sym: number): [number, number] => {
    if (sym < 144) return [0x30 + sym, 8];
    if (sym < 256) return [0x190 + (sym - 144), 9];
    if (sym < 280) return [sym - 256, 7];
    return [0xc0 + (sym - 280), 8];
  };
  writeBits(1, 1); // BFINAL
  writeBits(1, 2); // BTYPE fixed
  // LZ77 greedy dengan hash 3-byte.
  const head = new Map<number, number>();
  const hash3 = (i: number) =>
    (((data[i] ?? 0) << 10) ^ ((data[i + 1] ?? 0) << 5) ^ (data[i + 2] ?? 0)) & 0x7fff;
  let i = 0;
  while (i < data.length) {
    let bestLen = 0, bestDist = 0;
    if (i + 3 <= data.length) {
      const prev = head.get(hash3(i));
      if (prev !== undefined && i - prev <= 32768) {
        let len = 0;
        while (len < 258 && i + len < data.length && data[prev + len] === data[i + len]) len++;
        if (len >= 3) { bestLen = len; bestDist = i - prev; }
      }
      head.set(hash3(i), i);
    }
    if (bestLen >= 3) {
      let li = LENGTH_CODES.length - 1;
      while (li > 0 && (LENGTH_CODES[li]?.[0] ?? 0) > bestLen) li--;
      const [base, extra] = LENGTH_CODES[li] ?? [3, 0];
      const [code, codeLen] = litCode(257 + li);
      writeCode(code, codeLen);
      if (extra) writeBits(bestLen - base, extra);
      let di = DIST_CODES.length - 1;
      while (di > 0 && (DIST_CODES[di]?.[0] ?? 0) > bestDist) di--;
      const [dbase, dextra] = DIST_CODES[di] ?? [1, 0];
      writeCode(di, 5);
      if (dextra) writeBits(bestDist - dbase, dextra);
      // Daftarkan posisi di dalam match agar match berikutnya panjang.
      for (let k = 1; k < bestLen && i + k + 3 <= data.length; k++) head.set(hash3(i + k), i + k);
      i += bestLen;
    } else {
      const [code, codeLen] = litCode(data[i] ?? 0);
      writeCode(code, codeLen);
      i++;
    }
  }
  const [endCode, endLen] = litCode(256);
  writeCode(endCode, endLen);
  if (bitLen > 0) out.push(bitBuf & 0xff);
  return new Uint8Array(out);
}

export function encodePng(src: Pixels): Uint8Array {
  const { width: w, height: h, data } = src;
  const raw = new Uint8Array(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0; // filter none
    raw.set(data.subarray(y * w * 4, (y + 1) * w * 4), y * (1 + w * 4) + 1);
  }
  const compressed = deflateFixed(raw);
  const zlib = new Uint8Array(2 + compressed.length + 4);
  zlib[0] = 0x78; zlib[1] = 0x9c;
  zlib.set(compressed, 2);
  new DataView(zlib.buffer).setUint32(2 + compressed.length, adler32(raw));
  const chunk = (type: string, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + body.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, body.length);
    for (let k = 0; k < 4; k++) out[4 + k] = type.charCodeAt(k);
    out.set(body, 8);
    view.setUint32(8 + body.length, crc32Bytes(out.subarray(4, 8 + body.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, w); iv.setUint32(4, h);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib),
    chunk("IEND", new Uint8Array(0)),
  ];
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.length; }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += ALPHABET[a >> 2];
    out += ALPHABET[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? "=" : ALPHABET[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? "=" : ALPHABET[c & 63];
  }
  return out;
}

export function pngDataUrl(src: Pixels): string {
  return `data:image/png;base64,${bytesToBase64(encodePng(src))}`;
}

// ---------- gambar contoh prosedural (berlabel Contoh, MIT) ----------

function blankPixels(w: number, h: number, bg: Rgb): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    data[p * 4] = bg.r; data[p * 4 + 1] = bg.g; data[p * 4 + 2] = bg.b; data[p * 4 + 3] = 255;
  }
  return { data, width: w, height: h };
}

function setPx(img: Pixels, x: number, y: number, c: Rgb) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const i = (y * img.width + x) * 4;
  img.data[i] = c.r; img.data[i + 1] = c.g; img.data[i + 2] = c.b; img.data[i + 3] = 255;
}

const hex = (s: string): Rgb => ({
  r: parseInt(s.slice(1, 3), 16), g: parseInt(s.slice(3, 5), 16), b: parseInt(s.slice(5, 7), 16),
});

/** Sheet contoh 3×3: 9 bentuk flat di latar polos untuk slicing + hapus latar. */
export function seedSheetPixels(): Pixels {
  const size = 768, cell = size / 3;
  const img = blankPixels(size, size, hex("#eef2f5"));
  const shapes: { color: string; test: (dx: number, dy: number) => boolean }[] = [
    { color: "#0f766e", test: (dx, dy) => dx * dx + dy * dy < 0.32 ** 2 },
    { color: "#b45309", test: (dx, dy) => Math.abs(dx) < 0.3 && Math.abs(dy) < 0.3 },
    { color: "#1d4ed8", test: (dx, dy) => dy > -0.34 && dy < 0.3 && Math.abs(dx) < (0.3 - dy) * 0.62 },
    { color: "#be123c", test: (dx, dy) => Math.abs(dx) + Math.abs(dy) < 0.38 },
    { color: "#15803d", test: (dx, dy) => { const d = Math.hypot(dx, dy); return d < 0.36 && d > 0.2; } },
    { color: "#7c3aed", test: (dx, dy) => Math.max(Math.abs(dx) * 0.866 + Math.abs(dy) * 0.5, Math.abs(dy)) < 0.32 },
    { color: "#0369a1", test: (dx, dy) => (Math.abs(dx) < 0.13 && Math.abs(dy) < 0.36) || (Math.abs(dy) < 0.13 && Math.abs(dx) < 0.36) },
    { color: "#c2410c", test: (dx, dy) => { const a = Math.atan2(dy, dx); const r = Math.hypot(dx, dy); return r < 0.2 + 0.16 * Math.abs(Math.sin(a * 2.5)); } },
    { color: "#0e7490", test: (dx, dy) => dy > -0.1 && dy < 0.32 && Math.abs(dx) < 0.34 - Math.abs(dy - 0.1) * 0.4 || (Math.hypot(dx, dy + 0.24) < 0.15) },
  ];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const col = Math.min(2, Math.floor(x / cell));
      const row = Math.min(2, Math.floor(y / cell));
      const shape = shapes[row * 3 + col];
      if (!shape) continue;
      const dx = (x - (col + 0.5) * cell) / cell;
      const dy = (y - (row + 0.5) * cell) / cell;
      if (shape.test(dx, dy)) setPx(img, x, y, hex(shape.color));
    }
  }
  return img;
}

/** Gambar flat contoh untuk analyzer try-vector + vectorize. */
export function seedFlatPixels(): Pixels {
  const size = 512;
  const img = blankPixels(size, size, hex("#bae6fd"));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = x / size, ny = y / size;
      if (Math.hypot(nx - 0.72, ny - 0.26) < 0.13) setPx(img, x, y, hex("#f59e0b"));
      else if (ny > 0.78) setPx(img, x, y, hex("#15803d"));
      else if (ny > 0.42 + Math.abs(nx - 0.3) * 0.85 && ny <= 0.78) setPx(img, x, y, hex("#166534"));
      else if (ny > 0.52 + Math.abs(nx - 0.68) * 0.8 && ny <= 0.78) setPx(img, x, y, hex("#14532d"));
      else if (Math.hypot(nx - 0.24, ny - 0.2) < 0.07 || Math.hypot(nx - 0.32, ny - 0.18) < 0.06) {
        setPx(img, x, y, hex("#ffffff"));
      }
    }
  }
  return img;
}

// ---------- paket images (§8): manifest + wrapper React/Vue ----------

export interface ImagesPackageCfg extends PackageCfg {
  baseUrl: string;
  budgetBytes: number;
}

export interface ManifestEntry {
  alt: string;
  width: number;
  height: number;
  formats: string[];
  sizes: number[];
  license: string;
  source: string;
}

export function assetContentHash(asset: ImageRecord, svgText: string): string {
  const original = asset.variants.find((v) => v.kind === "original");
  return sha256Hex(stableStringify({
    name: asset.name, kind: asset.kind, width: asset.width, height: asset.height,
    alt: asset.alt, decorative: asset.decorative,
    original: original ? sha256Hex(original.dataUrl) : sha256Hex(svgText),
  }));
}

const REACT_IMAGES_WRAPPER = `import { createElement } from "react";
import { manifest } from "./manifest.js";

function srcSetFor(name, format, base) {
  const entry = manifest.images[name];
  return entry.sizes.map((w) => base + "images/" + name + "/" + w + "." + format + " " + w + "w").join(", ");
}

export function StudioImage(props) {
  const entry = manifest.images[props.name];
  if (!entry) throw new Error("Gambar tidak ada di manifest: " + props.name);
  if (!props.decorative && !(props.alt ?? entry.alt)) {
    throw new Error("Prop alt wajib diisi (atau decorative=true) untuk gambar " + props.name);
  }
  const base = props.baseUrl ?? manifest.baseUrl ?? "./";
  const width = props.width ?? entry.width;
  const height = props.height ?? Math.round((entry.height * width) / entry.width);
  const imgProps = {
    alt: props.decorative ? "" : (props.alt ?? entry.alt),
    width, height,
    loading: props.loading ?? "lazy",
    decoding: "async",
    className: props.className,
  };
  if (entry.formats.length === 1 && entry.formats[0] === "svg") {
    return createElement("img", { ...imgProps, src: base + "svg/" + props.name + ".svg" });
  }
  const fallback = entry.formats.includes("png") ? "png" : entry.formats[entry.formats.length - 1];
  const largest = entry.sizes[entry.sizes.length - 1];
  const sources = entry.formats
    .filter((f) => f !== fallback)
    .map((f) => createElement("source", {
      key: f, type: "image/" + f, srcSet: srcSetFor(props.name, f, base), sizes: props.sizes,
    }));
  return createElement(
    "picture", null, ...sources,
    createElement("img", {
      ...imgProps,
      src: base + "images/" + props.name + "/" + largest + "." + fallback,
      srcSet: srcSetFor(props.name, fallback, base),
      sizes: props.sizes,
    }),
  );
}

export { manifest };
`;

const VUE_IMAGES_WRAPPER = `import { defineComponent, h } from "vue";
import { manifest } from "./manifest.js";

function srcSetFor(name, format, base) {
  const entry = manifest.images[name];
  return entry.sizes.map((w) => base + "images/" + name + "/" + w + "." + format + " " + w + "w").join(", ");
}

export const StudioImage = defineComponent({
  name: "StudioImage",
  props: {
    name: { type: String, required: true },
    width: { type: Number, default: undefined },
    height: { type: Number, default: undefined },
    alt: { type: String, default: undefined },
    decorative: { type: Boolean, default: false },
    loading: { type: String, default: "lazy" },
    sizes: { type: String, default: undefined },
    baseUrl: { type: String, default: undefined },
  },
  setup(props) {
    return () => {
      const entry = manifest.images[props.name];
      if (!entry) throw new Error("Gambar tidak ada di manifest: " + props.name);
      if (!props.decorative && !(props.alt ?? entry.alt)) {
        throw new Error("Prop alt wajib diisi (atau decorative=true) untuk gambar " + props.name);
      }
      const base = props.baseUrl ?? manifest.baseUrl ?? "./";
      const width = props.width ?? entry.width;
      const height = props.height ?? Math.round((entry.height * width) / entry.width);
      const imgProps = {
        alt: props.decorative ? "" : (props.alt ?? entry.alt),
        width, height, loading: props.loading, decoding: "async",
      };
      if (entry.formats.length === 1 && entry.formats[0] === "svg") {
        return h("img", { ...imgProps, src: base + "svg/" + props.name + ".svg" });
      }
      const fallback = entry.formats.includes("png") ? "png" : entry.formats[entry.formats.length - 1];
      const largest = entry.sizes[entry.sizes.length - 1];
      const sources = entry.formats
        .filter((f) => f !== fallback)
        .map((f) => h("source", {
          type: "image/" + f, srcset: srcSetFor(props.name, f, base), sizes: props.sizes,
        }));
      return h("picture", null, [
        ...sources,
        h("img", {
          ...imgProps,
          src: base + "images/" + props.name + "/" + largest + "." + fallback,
          srcset: srcSetFor(props.name, fallback, base),
          sizes: props.sizes,
        }),
      ]);
    };
  },
});

export { manifest };
`;

function imagesTypes(names: string[]): string {
  const union = names.length ? names.map((n) => JSON.stringify(n)).join(" | ") : "string";
  return `export type ImageName = ${union};

export interface StudioImageProps {
  name: ImageName;
  width?: number;
  height?: number;
  /** Wajib kecuali decorative=true. Default dari manifest bila terisi. */
  alt?: string;
  decorative?: boolean;
  loading?: "lazy" | "eager";
  sizes?: string;
  baseUrl?: string;
  className?: string;
}

export interface ImageManifestEntry {
  alt: string;
  width: number;
  height: number;
  formats: string[];
  sizes: number[];
  license: string;
  source: string;
}

export declare const manifest: {
  schemaVersion: 1;
  baseUrl: string;
  images: Record<ImageName, ImageManifestEntry>;
};
`;
}

/** File teks paket images (manifest, wrapper, README, package.json, LICENSE). */
export function codegenImagesPackageText(
  cfg: ImagesPackageCfg,
  entries: Record<string, ManifestEntry>,
  version: string,
  changelog: string,
  licenseAttribution: string,
): GenFile[] {
  const full = fullPackageName(cfg.name, cfg.scope);
  const names = Object.keys(entries).sort();
  const manifest = { schemaVersion: 1, baseUrl: cfg.baseUrl || "./", images: entries };
  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;
  const manifestJs = `// Metadata manifest (tanpa byte gambar — aset dimuat via URL/baseUrl).\nexport const manifest = ${JSON.stringify(manifest, null, 2)};\n`;
  const pkgJson: Record<string, unknown> = {
    name: full,
    version,
    description: "Paket gambar dibangkitkan oleh Glyffa (manifest + wrapper picture/srcset).",
    license: cfg.license || "UNLICENSED",
    keywords: cfg.keywords,
    type: "module",
    sideEffects: false,
    main: "./dist/esm/index.js",
    module: "./dist/esm/index.js",
    types: "./dist/types/index.d.ts",
    exports: {
      ".": { types: "./dist/types/index.d.ts", import: "./dist/esm/index.js" },
      "./vue": { types: "./dist/types/vue.d.ts", import: "./dist/esm/vue.js" },
      "./manifest.json": "./manifest.json",
      "./images/*": "./images/*",
      "./svg/*": "./svg/*",
      "./package.json": "./package.json",
    },
    files: ["dist", "images", "svg", "manifest.json", "README.md", "LICENSE", "CHANGELOG.md"],
    peerDependencies: { react: ">=18", vue: ">=3.2" },
    peerDependenciesMeta: { react: { optional: true }, vue: { optional: true } },
  };
  if (cfg.repository) pkgJson["repository"] = { type: "git", url: cfg.repository };
  const readme = `# ${full}

Paket gambar v${version}, dibangkitkan oleh Glyffa (generator ${GENERATOR_VERSION}).
Aset gambar TIDAK ditanam di bundel JS: wrapper merender \`<picture>\` + \`srcset\` yang menunjuk
file di \`images/<name>/<width>.<format>\` (atau \`svg/<name>.svg\`) relatif terhadap \`baseUrl\`.

## Instalasi

\`\`\`bash
npm install ${full}
\`\`\`

Pemuatan aset (pilih satu, sesuai bundler kamu):
1. **baseUrl/CDN** — salin folder \`images/\` (dan \`svg/\`) ke CDN/folder publik, lalu
   \`<StudioImage name="…" baseUrl="https://cdn.example.com/assets/" />\`.
2. **Folder publik** — salin \`node_modules/${full}/images\` ke folder publik saat build.
3. **Impor URL bundler** — impor file per gambar langsung, mis.
   \`import url from "${full}/images/<name>/512.webp"\` (dukungan bergantung bundler).

## Penggunaan React

\`\`\`tsx
import { StudioImage } from ${JSON.stringify(full)};

<StudioImage name=${JSON.stringify(names[0] ?? "contoh")} width={256} />
\`\`\`

## Penggunaan Vue

\`\`\`vue
<script setup>
import { StudioImage } from "${full}/vue";
</script>

<template>
  <StudioImage name="${names[0] ?? "contoh"}" :width="256" />
</template>
\`\`\`

## Props

| Prop | Tipe | Default | Catatan |
|---|---|---|---|
| name | ImageName | — | wajib, kunci manifest |
| width/height | number | manifest | mencegah layout shift |
| alt | string | manifest | WAJIB kecuali decorative |
| decorative | boolean | false | alt="" untuk gambar dekoratif |
| loading | "lazy" \\| "eager" | "lazy" | decoding selalu async |
| sizes | string | — | atribut sizes untuk srcset |
| baseUrl | string | ${JSON.stringify(cfg.baseUrl || "./")} | awalan URL aset |

## Gambar (${names.length})

${names.map((n) => `- \`${n}\` — ${entries[n]?.alt || "(dekoratif)"} (${entries[n]?.width}×${entries[n]?.height}, ${entries[n]?.formats.join("/")})`).join("\n")}
`;
  const reactTypes = `${imagesTypes(names)}
export declare function StudioImage(props: StudioImageProps): import("react").ReactElement;
`;
  const vueTypes = `${imagesTypes(names)}
export declare const StudioImage: import("vue").DefineComponent<StudioImageProps>;
`;
  return [
    { path: "package.json", content: `${JSON.stringify(pkgJson, null, 2)}\n` },
    { path: "README.md", content: readme },
    { path: "LICENSE", content: licenseAttribution },
    { path: "CHANGELOG.md", content: changelog },
    { path: "manifest.json", content: manifestJson },
    { path: "dist/esm/manifest.js", content: manifestJs },
    { path: "dist/esm/index.js", content: REACT_IMAGES_WRAPPER },
    { path: "dist/esm/vue.js", content: VUE_IMAGES_WRAPPER },
    { path: "dist/types/index.d.ts", content: reactTypes },
    { path: "dist/types/vue.d.ts", content: vueTypes },
  ];
}
