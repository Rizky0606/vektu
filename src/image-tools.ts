// Helper browser pipeline gambar M2: Canvas hanya untuk decode/encode/resize;
// algoritma piksel (analyzer, slicing, hapus latar, vectorize) ada di
// image-core yang sama dengan server. EXIF sensitif hilang pada varian web
// karena re-encode Canvas tidak menyalin metadata.

import {
  analyzeImage, MAX_IMAGE_DIMENSION, MAX_IMAGE_FILE_BYTES, MAX_IMAGE_PIXELS,
  type ImageAnalysis, type ImageVariant, type Pixels,
} from "./core/image-core";

export type SniffedFormat = "png" | "jpeg" | "webp" | "avif" | null;

/** Validasi magic bytes, bukan hanya ekstensi/MIME dari browser. */
export function sniffImageFormat(bytes: Uint8Array): SniffedFormat {
  const ascii = (from: number, to: number) =>
    new TextDecoder("ascii").decode(bytes.slice(from, to));
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  if (bytes.length >= 12 && ascii(4, 8) === "ftyp") {
    const brand = ascii(8, 12);
    if (brand.startsWith("avif") || brand.startsWith("avis")) return "avif";
  }
  return null;
}

export const FORMAT_MIME: Record<string, string> = {
  png: "image/png", jpeg: "image/jpeg", jpg: "image/jpeg",
  webp: "image/webp", avif: "image/avif",
};

export function dataUrlBytes(dataUrl: string): number {
  const b64 = dataUrl.split(",")[1] ?? "";
  return Math.floor((b64.length * 3) / 4);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

let avifSupport: boolean | null = null;
/** AVIF hanya bila browser benar-benar bisa encode; tidak ada file palsu. */
export async function browserSupportsAvif(): Promise<boolean> {
  if (avifSupport !== null) return avifSupport;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 4; canvas.height = 4;
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/avif", 0.8));
    avifSupport = Boolean(blob && blob.type === "image/avif");
  } catch {
    avifSupport = false;
  }
  return avifSupport;
}

export async function loadBitmapFromDataUrl(dataUrl: string): Promise<ImageBitmap> {
  const blob = await (await fetch(dataUrl)).blob();
  return createImageBitmap(blob);
}

export function canvasOf(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D tidak tersedia di browser ini.");
  return [canvas, ctx];
}

export function pixelsFromBitmap(bitmap: ImageBitmap, maxDim?: number): Pixels {
  const scale = maxDim ? Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height)) : 1;
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const [, ctx] = canvasOf(w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  return { data: img.data, width: w, height: h };
}

export async function pixelsFromDataUrl(dataUrl: string, maxDim?: number): Promise<Pixels> {
  const bitmap = await loadBitmapFromDataUrl(dataUrl);
  try {
    return pixelsFromBitmap(bitmap, maxDim);
  } finally {
    bitmap.close();
  }
}

export function canvasFromPixels(pixels: Pixels): HTMLCanvasElement {
  const [canvas, ctx] = canvasOf(pixels.width, pixels.height);
  const img = new ImageData(
    new Uint8ClampedArray(pixels.data), pixels.width, pixels.height,
  );
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export async function encodeCanvas(
  canvas: HTMLCanvasElement, format: string, quality = 0.88,
): Promise<string> {
  const mime = FORMAT_MIME[format] ?? "image/png";
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, mime, quality));
  if (!blob) throw new Error(`Browser gagal encode ${format}.`);
  if (blob.type !== mime) {
    throw new Error(
      `Browser tidak mendukung encode ${format.toUpperCase()} (hasil ${blob.type || "kosong"}). Format ini ditandai tidak tersedia, tidak dibuatkan file palsu.`,
    );
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Gagal membaca hasil encode."));
    reader.readAsDataURL(blob);
  });
}

export async function encodePixels(pixels: Pixels, format: string, quality = 0.88): Promise<string> {
  return encodeCanvas(canvasFromPixels(pixels), format, quality);
}

async function resizedVariant(
  bitmap: ImageBitmap, kind: ImageVariant["kind"], maxDim: number, format: string,
): Promise<ImageVariant> {
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const [canvas, ctx] = canvasOf(w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  const dataUrl = await encodeCanvas(canvas, format);
  return { kind, format, width: w, height: h, bytes: dataUrlBytes(dataUrl), dataUrl };
}

/** Varian web (1x maks 1024, 2x maks 2048 bila lebih besar) + thumbnail 320. */
export async function makeVariants(
  bitmap: ImageBitmap, originalDataUrl: string, originalFormat: string,
): Promise<ImageVariant[]> {
  const variants: ImageVariant[] = [{
    kind: "original", format: originalFormat,
    width: bitmap.width, height: bitmap.height,
    bytes: dataUrlBytes(originalDataUrl), dataUrl: originalDataUrl,
  }];
  variants.push(await resizedVariant(bitmap, "web", 1024, "webp"));
  if (Math.max(bitmap.width, bitmap.height) > 1024) {
    variants.push(await resizedVariant(bitmap, "web2x", 2048, "webp"));
  }
  variants.push(await resizedVariant(bitmap, "thumbnail", 320, "webp"));
  return variants;
}

export interface PreparedImage {
  name: string;
  width: number;
  height: number;
  mime: string;
  variants: ImageVariant[];
  analysis: ImageAnalysis;
}

/** Ingest satu file gambar: magic bytes → batas → decode → varian → analyzer. */
export async function prepareImageFile(file: File): Promise<PreparedImage> {
  if (file.size > MAX_IMAGE_FILE_BYTES) {
    throw new Error(
      `${file.name}: ${(file.size / (1024 * 1024)).toFixed(1)} MB melebihi batas ${MAX_IMAGE_FILE_BYTES / (1024 * 1024)} MB per file.`,
    );
  }
  const buf = new Uint8Array(await file.arrayBuffer());
  const format = sniffImageFormat(buf);
  if (!format) {
    throw new Error(`${file.name}: magic bytes bukan PNG/JPG/WebP/AVIF — ditolak walau ekstensinya gambar.`);
  }
  const mime = FORMAT_MIME[format] ?? "image/png";
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([buf], { type: mime }));
  } catch {
    throw new Error(`${file.name}: browser tidak bisa decode ${format.toUpperCase()} ini.`);
  }
  try {
    if (bitmap.width > MAX_IMAGE_DIMENSION || bitmap.height > MAX_IMAGE_DIMENSION ||
        bitmap.width * bitmap.height > MAX_IMAGE_PIXELS) {
      throw new Error(
        `${file.name}: dimensi ${bitmap.width}×${bitmap.height} melebihi batas ${MAX_IMAGE_DIMENSION}px/sisi atau ${MAX_IMAGE_PIXELS / 1_000_000} megapiksel (anti decompression bomb).`,
      );
    }
    const originalDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Gagal membaca file."));
      reader.readAsDataURL(new Blob([buf], { type: mime }));
    });
    const variants = await makeVariants(bitmap, originalDataUrl, format === "jpeg" ? "jpeg" : format);
    const analysis = analyzeImage(pixelsFromBitmap(bitmap, 512));
    return {
      name: file.name, width: bitmap.width, height: bitmap.height,
      mime, variants, analysis,
    };
  } finally {
    bitmap.close();
  }
}

/** Siapkan aset dari piksel hasil olahan (slicing/hapus latar): original PNG + varian. */
export async function prepareFromPixels(pixels: Pixels): Promise<{
  width: number; height: number; mime: string;
  variants: ImageVariant[]; analysis: ImageAnalysis;
}> {
  const originalDataUrl = await encodePixels(pixels, "png");
  const bitmap = await loadBitmapFromDataUrl(originalDataUrl);
  try {
    const variants = await makeVariants(bitmap, originalDataUrl, "png");
    return {
      width: pixels.width, height: pixels.height, mime: "image/png",
      variants, analysis: analyzeImage(pixels),
    };
  } finally {
    bitmap.close();
  }
}

/** Render SVG (dari IconNode tersanitasi) ke dataUrl PNG untuk thumbnail/diff. */
export async function svgToPngDataUrl(svgText: string, width: number, height: number): Promise<string> {
  const blob = new Blob([svgText], { type: "image/svg+xml" });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Gagal render SVG."));
      img.src = url;
    });
    const [canvas, ctx] = canvasOf(width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return await encodeCanvas(canvas, "png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Persentase piksel berbeda antara dua render (diff visual vectorize). */
export function pixelDiffRatio(a: Pixels, b: Pixels): number {
  const w = Math.min(a.width, b.width);
  const h = Math.min(a.height, b.height);
  let diff = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ia = (y * a.width + x) * 4;
      const ib = (y * b.width + x) * 4;
      // Premultiplied alpha: RGB piksel transparan tidak ikut dihitung.
      const aa = (a.data[ia + 3] ?? 0) / 255;
      const ab = (b.data[ib + 3] ?? 0) / 255;
      const d = Math.abs((a.data[ia] ?? 0) * aa - (b.data[ib] ?? 0) * ab) +
        Math.abs((a.data[ia + 1] ?? 0) * aa - (b.data[ib + 1] ?? 0) * ab) +
        Math.abs((a.data[ia + 2] ?? 0) * aa - (b.data[ib + 2] ?? 0) * ab) +
        Math.abs((a.data[ia + 3] ?? 0) - (b.data[ib + 3] ?? 0));
      if (d > 48) diff++;
    }
  }
  return w * h ? diff / (w * h) : 0;
}

/** File gambar paket images: resize ke lebar target, encode format, base64. */
export async function packageImageFile(
  originalDataUrl: string, targetWidth: number, format: string,
): Promise<string> {
  const bitmap = await loadBitmapFromDataUrl(originalDataUrl);
  try {
    const scale = targetWidth / bitmap.width;
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const [canvas, ctx] = canvasOf(w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    const dataUrl = await encodeCanvas(canvas, format, 0.88);
    return dataUrl.split(",")[1] ?? "";
  } finally {
    bitmap.close();
  }
}
