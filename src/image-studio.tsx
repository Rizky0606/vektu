// UI pipeline gambar M2: Library Gambar/Ilustrasi, detail + analyzer,
// slicing sheet, hapus latar, vectorize dengan perbandingan, impor gambar &
// ilustrasi, dan build paket images. Pemrosesan di browser (Canvas +
// image-core); hasil persisten di IndexedDB lewat lapisan lokal.

import {
  createElement, useEffect, useMemo, useRef, useState,
  type ChangeEvent, type DragEvent, type ReactNode,
} from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { actionFields } from "./fields";
import { api } from "./api";
import { useImageMetadataCollection } from "./image-metadata";

const FIELDS = actionFields();
import type { CollectionRecord, ImageMetadata, ImageRecord, PackageRecord } from "./core/actions";
import {
  ingestSvg, normalizeKebab, serializeSvg, type IconNode,
} from "./core/icon-core";
import {
  alphaBounds, autoDetectBoxes, cropPixels, gridBoxes, removePlainBackground,
  vectorizeImage, type SliceBox,
} from "./core/image-core";
import {
  browserSupportsAvif, dataUrlBytes, encodePixels, formatBytes, packageImageFile,
  pixelDiffRatio, pixelsFromDataUrl, prepareFromPixels, prepareImageFile,
  svgToPngDataUrl, type PreparedImage,
} from "./image-tools";

const inputCls =
  "min-h-11 w-full rounded border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-[15px] text-[var(--text)]";
const btnCls =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-[15px] font-medium text-[var(--text)] hover:border-[var(--accent)] hover:bg-[var(--surface2)] disabled:opacity-50";
const primaryCls =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded bg-[var(--accent)] px-4 py-2.5 text-[15px] font-semibold text-[var(--on-accent)] hover:opacity-90 disabled:opacity-50";
const labelCls = "mb-1.5 block text-sm font-medium text-[var(--text)]";

export interface ConfirmState {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
}

function Badge({ tone, children }: { tone: "ok" | "warn" | "err" | "dim"; children: ReactNode }) {
  const cls = {
    ok: "bg-[var(--ok-bg)] text-[var(--ok)]",
    warn: "bg-[var(--warn-bg)] text-[var(--warn)]",
    err: "bg-[var(--err-bg)] text-[var(--err)]",
    dim: "bg-[var(--surface2)] text-[var(--dim)]",
  }[tone];
  return <span className={`mono inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold ${cls}`}>{children}</span>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className={labelCls}>{label}</span>
      {children}
    </label>
  );
}

const RECO_LABEL: Record<string, string> = {
  "keep-raster": "keep-raster",
  "try-vector": "try-vector",
  either: "either",
};

function recoBadge(image: ImageMetadata | ImageRecord) {
  if (!image.analysis) return null;
  const r = image.analysis.recommendation;
  return (
    <Badge tone={r === "try-vector" ? "ok" : r === "keep-raster" ? "warn" : "dim"}>
      {RECO_LABEL[r]} · {image.analysis.class}
    </Badge>
  );
}

function thumbOf(image: ImageRecord): string | null {
  return (
    image.variants.find((v) => v.kind === "thumbnail")?.dataUrl ??
    image.variants.find((v) => v.kind === "web")?.dataUrl ??
    image.variants.find((v) => v.kind === "original")?.dataUrl ??
    null
  );
}

function originalOf(image: ImageRecord): string | null {
  return image.variants.find((v) => v.kind === "original")?.dataUrl ?? thumbOf(image);
}

// Render ilustrasi dari IconNode tersanitasi (tidak pernah string mentah).
const REACT_ATTR: Record<string, string> = {
  "stroke-width": "strokeWidth", "stroke-linecap": "strokeLinecap",
  "stroke-linejoin": "strokeLinejoin", "fill-rule": "fillRule",
  "clip-rule": "clipRule", "clip-path": "clipPath",
  "stop-color": "stopColor", "stop-opacity": "stopOpacity",
  "fill-opacity": "fillOpacity", "stroke-opacity": "strokeOpacity",
};
function NodeEl({ node }: { node: IconNode }): ReactNode {
  const [tag, attrs, kids] = node;
  const props: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(attrs)) props[REACT_ATTR[k] ?? k] = v;
  return createElement(tag, props, ...(kids ?? []).map((k, i) => <NodeEl key={i} node={k} />));
}
export function IllustrationView({ image, size = 96 }: { image: ImageMetadata | ImageRecord; size?: number }) {
  if (!image.svg) return null;
  return createElement(
    "svg",
    { viewBox: image.svg.viewBox, width: size, height: size, "aria-hidden": "true", role: "presentation" },
    ...image.svg.node.map((n, i) => <NodeEl key={i} node={n} />),
  );
}

// ---------- Library Gambar / Ilustrasi ----------

export function ImageLibrary({
  images, imagePage, collections, kindTab, search, invalidate, notify, askConfirm, goImport,
}: {
  images: ImageMetadata[];
  imagePage: { nextCursor: string | null; total: number };
  collections: CollectionRecord[];
  kindTab: "gambar" | "ilustrasi";
  search: string;
  invalidate: () => void;
  notify: (m: string) => void;
  askConfirm: (c: ConfirmState) => void;
  goImport: () => void;
}) {
  const [trash, setTrash] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState("all");
  const [recoFilter, setRecoFilter] = useState("all");
  const [extraImages, setExtraImages] = useState<ImageMetadata[]>([]);
  const [nextCursor, setNextCursor] = useState(imagePage.nextCursor);
  useEffect(() => { setExtraImages([]); setNextCursor(imagePage.nextCursor); }, [images, imagePage.nextCursor]);
  const allMetadataQuery = useImageMetadataCollection(
    Boolean(search.trim()) || trash || kindFilter !== "all" || recoFilter !== "all" || kindTab === "ilustrasi" || Boolean(selectedId),
    images, imagePage.nextCursor,
  );
  const imageCounts = useQuery({ queryKey: ["image-metadata-counts"], queryFn: () => api.getImageMetadataCounts({}) });
  const loadNext = useMutation({
    mutationFn: () => api.listImages({ cursor: nextCursor ?? undefined }),
    onSuccess: (page) => { setExtraImages((current) => [...current, ...(page.items as unknown as ImageMetadata[])]); setNextCursor(page.nextCursor); },
    onError: (error) => notify(`Gagal memuat gambar berikutnya: ${String(error)}`),
  });

  const allImages = useMemo(() => allMetadataQuery.data ?? [...images, ...extraImages], [allMetadataQuery.data, images, extraImages]);
  const metadataForFiltering = allMetadataQuery.data ?? [...images, ...extraImages];
  const base = metadataForFiltering.filter((i) =>
    kindTab === "ilustrasi" ? i.kind === "illustration" : i.kind !== "illustration");
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = base.filter((i) => (trash ? i.deletedAt : !i.deletedAt));
    if (kindFilter !== "all") list = list.filter((i) => i.kind === kindFilter);
    if (recoFilter !== "all") list = list.filter((i) => i.analysis?.recommendation === recoFilter);
    if (q) {
      list = list.filter((i) =>
        i.name.toLowerCase().includes(q) || i.tags.some((t) => t.toLowerCase().includes(q)) ||
        i.alt.toLowerCase().includes(q));
    }
    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  }, [base, trash, kindFilter, recoFilter, search]);

  const selected = allImages.find((i) => i.id === selectedId) ?? null;
  const selectedDetail = useQuery({
    queryKey: ["image-detail", selectedId],
    queryFn: async () => await api.getImageDetail({ imageId: selectedId! }) as unknown as ImageRecord,
    enabled: Boolean(selectedId),
  });
  const trashCount = kindTab === "ilustrasi"
    ? imageCounts.data?.deletedByKind.illustration ?? 0
    : (imageCounts.data?.deleted ?? 0) - (imageCounts.data?.deletedByKind.illustration ?? 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-sm text-[var(--dim)]">
          {kindTab === "gambar"
            ? "Gambar raster + source-sheet. Original immutable; varian web/thumbnail dibuat via Canvas (EXIF hilang). Analyzer hanya menyarankan — kamu yang memutuskan."
            : "Ilustrasi SVG non-ikon (multicolor) lewat sanitizer yang sama, linter relaks. Masuk paket images sebagai svg/<nama>.svg."}
        </p>
        <button type="button" className={primaryCls} onClick={goImport}>
          {kindTab === "gambar" ? "Impor gambar" : "Impor ilustrasi"}
        </button>
        <button type="button" className={btnCls} aria-pressed={trash}
          onClick={() => setTrash(!trash)}>
          {trash ? "Kembali ke library" : `Trash (${trashCount})`}
        </button>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        {kindTab === "gambar" && (
          <Field label="Jenis aset">
            <select aria-label="Filter jenis aset gambar" className={inputCls} value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value)}>
              <option value="all">Semua (gambar + sheet)</option>
              <option value="image">Gambar</option>
              <option value="source-sheet">Source-sheet</option>
            </select>
          </Field>
        )}
        {kindTab === "gambar" && (
          <Field label="Rekomendasi analyzer">
            <select aria-label="Filter rekomendasi analyzer" className={inputCls} value={recoFilter}
              onChange={(e) => setRecoFilter(e.target.value)}>
              <option value="all">Semua rekomendasi</option>
              <option value="keep-raster">keep-raster</option>
              <option value="try-vector">try-vector</option>
              <option value="either">either</option>
            </select>
          </Field>
        )}
      </div>

      {allMetadataQuery.isPending && allMetadataQuery.fetchStatus !== "idle" ? (
        <div role="status" className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-8 text-center text-sm text-[var(--dim)]">
          Memuat seluruh metadata untuk pencarian dan filter…
        </div>
      ) : allMetadataQuery.isError ? (
        <div role="alert" className="rounded-lg border border-[var(--err)] bg-[var(--surface)] p-8 text-sm text-[var(--err)]">
          Metadata seluruh aset gagal dimuat: {String(allMetadataQuery.error)}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
          <p className="font-bold">{trash ? "Trash kosong" : "Belum ada aset yang cocok"}</p>
          <p className="mt-1 text-sm text-[var(--dim)]">
            {trash
              ? "Aset yang dihapus lunak muncul di sini dan bisa di-restore."
              : kindTab === "gambar"
                ? "Impor PNG/JPG/WebP/AVIF, atau coba contoh bawaan contoh-sheet-3x3 dan contoh-gambar-flat."
                : "Impor SVG ilustrasi berwarna/besar di halaman Impor."}
          </p>
          {!trash && (
            <button type="button" className={`${primaryCls} mt-4`} onClick={goImport}>
              Ke halaman Impor
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {filtered.map((image) => {
            return (
              <div key={image.id} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
                <button
                  type="button"
                  onClick={() => setSelectedId(image.id)}
                  aria-label={`Buka detail aset ${image.name}`}
                  className="checker flex h-32 w-full items-center justify-center overflow-hidden rounded-lg border border-[var(--border)]"
                >
                  {image.kind === "illustration" ? (
                    <IllustrationView image={image} size={96} />
                  ) : (
                    <span className="text-xs text-[var(--dim)]">buka detail untuk pratinjau</span>
                  )}
                </button>
                <p className="mt-2 truncate text-sm font-semibold" title={image.name}>{image.name}</p>
                <p className="text-xs text-[var(--dim)]">
                  {image.kind} · {image.width}×{image.height}
                  {image.sourceAssetId ? " · hasil turunan" : ""}
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {recoBadge(image)}
                  <Badge tone={image.license.toLowerCase() === "unknown" || !image.license ? "warn" : "dim"}>
                    {image.license || "unknown"}
                  </Badge>
                  {!image.decorative && !image.alt.trim() && <Badge tone="warn">alt kosong</Badge>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selected && (selectedDetail.data ? (
        <ImageDetail
          key={selected.id}
          image={selectedDetail.data}
          images={allImages}
          collections={collections}
          close={() => setSelectedId(null)}
          invalidate={invalidate}
          notify={notify}
          askConfirm={askConfirm}
          openImage={setSelectedId}
        />
      ) : (
        <div role="dialog" aria-modal="true" aria-label={`Detail aset ${selected.name}`} className="fixed inset-0 z-40 grid place-items-center bg-black/50 p-4">
          <p className="rounded-lg bg-[var(--surface)] p-5 text-sm">Memuat payload aset…</p>
          <button type="button" className={btnCls} onClick={() => setSelectedId(null)}>Tutup</button>
        </div>
      ))}
      {nextCursor && !allMetadataQuery.data && !allMetadataQuery.isFetching && (
        <div className="flex justify-center">
          <button type="button" className={btnCls} disabled={loadNext.isPending} onClick={() => loadNext.mutate()}>
            {loadNext.isPending ? "Memuat…" : `Muat gambar berikutnya (${allImages.length} dari ${imagePage.total})`}
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- Detail aset + alat ----------

function ImageDetail({
  image, images, collections, close, invalidate, notify, askConfirm, openImage,
}: {
  image: ImageRecord;
  images: ImageMetadata[];
  collections: CollectionRecord[];
  close: () => void;
  invalidate: () => void;
  notify: (m: string) => void;
  askConfirm: (c: ConfirmState) => void;
  openImage: (id: string) => void;
}) {
  const [tool, setTool] = useState<"detail" | "slicing" | "latar" | "vectorize" | "metadata">("detail");
  const parent = image.sourceAssetId ? images.find((i) => i.id === image.sourceAssetId) : null;
  const children = images.filter((i) => i.sourceAssetId === image.id && !i.deletedAt);
  const original = originalOf(image);

  const del = useMutation({
    mutationFn: (permanent: boolean) => api.deleteImage({ id: image.id, permanent }),
    onSuccess: (res) => { notify(res.message); invalidate(); if (res.ok) close(); },
    onError: (e) => notify(`Gagal menghapus: ${String(e)}`),
  });
  const restore = useMutation({
    mutationFn: () => api.restoreImage({ id: image.id }),
    onSuccess: (res) => { notify(res.message); invalidate(); },
    onError: (e) => notify(`Gagal restore: ${String(e)}`),
  });
  const vision = useMutation({
    mutationFn: () => api.analyzeImageVision({ imageId: image.id }),
    onSuccess: (res) => { notify(res.message); invalidate(); },
    onError: (e) => notify(`Analisis vision gagal: ${String(e)}`),
  });

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      role="dialog" aria-modal="true" aria-label={`Detail aset ${image.name}`}>
      <div className="max-h-[94vh] w-full max-w-4xl overflow-y-auto rounded-t-2xl bg-[var(--surface)] p-5 pb-safe sm:rounded-lg">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="section-title mr-auto">{image.name}</h2>
          <Badge tone="dim">{image.kind}</Badge>
          {recoBadge(image)}
          <button type="button" className={btnCls} onClick={close} aria-label="Tutup detail aset">
            Tutup
          </button>
        </div>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {image.width}×{image.height} · {image.mime} · lisensi {image.license}
          {image.source ? ` · sumber: ${image.source}` : ""}
          {parent ? <> · lineage dari <button type="button" className="underline" onClick={() => openImage(parent.id)}>{parent.name}</button></> : ""}
        </p>
        {image.alt && <p className="mt-1 text-sm">Alt: {image.alt}</p>}
        {image.decorative && <p className="mt-1 text-sm text-[var(--dim)]">Ditandai decorative (alt kosong disengaja).</p>}

        <div className="mt-3 flex flex-wrap gap-1" role="tablist" aria-label="Alat aset">
          {([
            ["detail", "Detail & analyzer"],
            ...(image.kind !== "illustration"
              ? [["slicing", "Slicing sheet"], ["latar", "Hapus latar"], ["vectorize", "Vectorize"]] as const
              : []),
            ["metadata", "Metadata"],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tool === id}
              onClick={() => setTool(id as typeof tool)}
              className={`rounded-full px-3 py-1.5 text-sm font-medium ${tool === id ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface2)]"}`}>
              {label}
            </button>
          ))}
        </div>

        {tool === "detail" && (
          <div className="mt-4 space-y-4">
            <div className="checker flex max-h-96 items-center justify-center overflow-hidden rounded-lg border border-[var(--border)] p-2">
              {image.kind === "illustration" ? (
                <IllustrationView image={image} size={320} />
              ) : original ? (
                <img src={original} alt={image.alt || image.name} className="max-h-92 max-w-full object-contain" />
              ) : null}
            </div>
            {image.lint.length > 0 && (
              <div className="rounded-lg bg-[var(--warn-bg)] p-3 text-sm text-[var(--warn)]">
                {image.lint.map((l, i) => <p key={i}>{l}</p>)}
              </div>
            )}
            {image.analysis && (
              <section aria-label="Hasil analyzer" className="rounded-lg border border-[var(--border)] p-4">
                <h3 className="font-bold">
                  Analyzer: {image.analysis.class} → {image.analysis.recommendation}{" "}
                  <span className="text-sm font-medium text-[var(--dim)]">
                    (keyakinan {Math.round(image.analysis.confidence * 100)}%)
                  </span>
                </h3>
                <dl className="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                  <div><dt className="text-[var(--dim)]">Warna dominan</dt><dd className="font-semibold">{image.analysis.metrics.dominantColors}</dd></div>
                  <div><dt className="text-[var(--dim)]">Cakupan 8 warna</dt><dd className="font-semibold">{Math.round(image.analysis.metrics.dominantCoverage * 100)}%</dd></div>
                  <div><dt className="text-[var(--dim)]">Proporsi gradasi</dt><dd className="font-semibold">{Math.round(image.analysis.metrics.gradientRatio * 100)}%</dd></div>
                  <div><dt className="text-[var(--dim)]">Area datar</dt><dd className="font-semibold">{Math.round(image.analysis.metrics.flatRatio * 100)}%</dd></div>
                  <div><dt className="text-[var(--dim)]">Ketajaman tepi</dt><dd className="font-semibold">{image.analysis.metrics.edgeSharpness.toFixed(2)}</dd></div>
                  <div><dt className="text-[var(--dim)]">Noise</dt><dd className="font-semibold">{image.analysis.metrics.noise.toFixed(2)}</dd></div>
                  <div><dt className="text-[var(--dim)]">Transparan</dt><dd className="font-semibold">{Math.round(image.analysis.metrics.transparentRatio * 100)}%</dd></div>
                  <div><dt className="text-[var(--dim)]">Estimasi vektor</dt><dd className="font-semibold">≈{image.analysis.vectorEstimate.paths} path / {formatBytes(image.analysis.vectorEstimate.approxBytes)}</dd></div>
                </dl>
                <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-[var(--dim)]">
                  {image.analysis.reasons.map((r, i) => <li key={i}>{r}</li>)}
                </ul>
                <p className="mt-2 text-xs text-[var(--dim)]">
                  Analyzer hanya menyarankan; keputusan raster vs vektor ada di kamu (tab Vectorize untuk membandingkan).
                </p>
              </section>
            )}
            <section aria-label="Analisis vision AI" className="rounded-lg border border-[var(--border)] p-4">
              <h3 className="font-bold">Analisis vision AI (M3, opsional)</h3>
              <p className="mt-1 text-sm text-[var(--dim)]">
                Saran teks tambahan dari provider vision terkonfigurasi (routing image-analysis).
                Hanya saran — rekomendasi analyzer lokal di atas tidak diubah tanpa keputusanmu.
                Gambar varian web dikirim ke provider pilihanmu sendiri (BYOK); provider Mock hanya mensimulasikan.
              </p>
              {image.visionSuggestion ? (
                <div className="mt-3 rounded-lg bg-[var(--surface2)] p-3 text-sm">
                  <p>{image.visionSuggestion.text}</p>
                  <p className="mt-2 text-xs text-[var(--dim)]">
                    {image.visionSuggestion.providerName} · model {image.visionSuggestion.model} ·{" "}
                    {new Date(image.visionSuggestion.at).toLocaleString("id-ID")}
                  </p>
                </div>
              ) : (
                <p className="mt-2 text-sm text-[var(--dim)]">Belum ada saran vision untuk gambar ini.</p>
              )}
              <button type="button" className={btnCls + " mt-3"} disabled={vision.isPending}
                onClick={() => vision.mutate()}>
                {vision.isPending ? "Menganalisis…" : image.visionSuggestion ? "Analisis ulang dengan vision" : "Analisis dengan vision"}
              </button>
            </section>
            <section aria-label="Varian gambar" className="rounded-lg border border-[var(--border)] p-4">
              <h3 className="font-bold">Varian</h3>
              {image.variants.length === 0 ? (
                <p className="mt-1 text-sm text-[var(--dim)]">
                  Ilustrasi SVG disimpan sebagai IconNode; file svg/ dibuat saat build paket images.
                </p>
              ) : (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[480px] text-left text-sm">
                    <thead><tr className="text-xs text-[var(--dim)]"><th className="py-1">Jenis</th><th>Format</th><th>Ukuran</th><th>Byte</th><th /></tr></thead>
                    <tbody>
                      {image.variants.map((v, i) => (
                        <tr key={i} className="border-t border-[var(--border)]">
                          <td className="py-1.5 font-medium">{v.kind}{v.kind === "original" ? " (immutable)" : ""}</td>
                          <td>{v.format}</td>
                          <td>{v.width}×{v.height}</td>
                          <td>{formatBytes(v.bytes)}</td>
                          <td>
                            <a className="underline" href={v.dataUrl} download={`${image.name}-${v.kind}.${v.format === "jpeg" ? "jpg" : v.format}`}>
                              Unduh
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="mt-2 text-xs text-[var(--dim)]">
                Varian web/thumbnail adalah re-encode Canvas: metadata EXIF sensitif tidak ikut tersalin.
              </p>
            </section>
            {children.length > 0 && (
              <section aria-label="Aset turunan" className="rounded-lg border border-[var(--border)] p-4">
                <h3 className="font-bold">Aset turunan ({children.length})</h3>
                <div className="mt-2 flex flex-wrap gap-2">
                  {children.map((c) => (
                    <button key={c.id} type="button" className={btnCls} onClick={() => openImage(c.id)}>
                      {c.name} ({c.kind})
                    </button>
                  ))}
                </div>
              </section>
            )}
            <div className="flex flex-wrap gap-2">
              {image.deletedAt ? (
                <>
                  <button type="button" className={primaryCls} disabled={restore.isPending}
                    onClick={() => restore.mutate()}>Restore dari trash</button>
                  <button type="button" className={btnCls} disabled={del.isPending}
                    onClick={() => askConfirm({
                      title: `Hapus permanen "${image.name}"?`,
                      body: "Original dan semua varian hilang permanen. Aset turunan tetap ada tetapi lineage-nya menunjuk aset yang sudah tidak ada.",
                      confirmLabel: "Hapus permanen",
                      onConfirm: () => del.mutate(true),
                    })}>Hapus permanen</button>
                </>
              ) : (
                <button type="button" className={btnCls} disabled={del.isPending}
                  onClick={() => askConfirm({
                    title: `Pindah "${image.name}" ke trash?`,
                    body: "Bisa di-restore dari trash tab ini.",
                    confirmLabel: "Pindah ke trash",
                    onConfirm: () => del.mutate(false),
                  })}>Hapus (trash)</button>
              )}
            </div>
          </div>
        )}

        {tool === "slicing" && image.kind !== "illustration" && (
          <SlicingTool image={image} invalidate={invalidate} notify={notify} />
        )}
        {tool === "latar" && image.kind !== "illustration" && (
          <BgRemoveTool image={image} invalidate={invalidate} notify={notify} />
        )}
        {tool === "vectorize" && image.kind !== "illustration" && (
          <VectorizeTool image={image} collections={collections} invalidate={invalidate} notify={notify} />
        )}
        {tool === "metadata" && (
          <ImageMetadataForm image={image} invalidate={invalidate} notify={notify} />
        )}
      </div>
    </div>
  );
}

function ImageMetadataForm({
  image, invalidate, notify,
}: { image: ImageRecord; invalidate: () => void; notify: (m: string) => void }) {
  const [name, setName] = useState(image.name);
  const [kind, setKind] = useState(image.kind);
  const [alt, setAlt] = useState(image.alt);
  const [decorative, setDecorative] = useState(image.decorative);
  const [tags, setTags] = useState(image.tags.join(", "));
  const [categories, setCategories] = useState(image.categories.join(", "));
  const [license, setLicense] = useState(image.license);
  const [source, setSource] = useState(image.source);
  const [author, setAuthor] = useState(image.author);
  const [error, setError] = useState("");
  const split = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
  const save = useMutation({
    mutationFn: () => api.updateImageMetadata({
      id: image.id, name: name.trim(), kind, alt, decorative,
      tags: split(tags), categories: split(categories),
      license, source, author,
    }),
    onSuccess: (res) => {
      if (!res.ok) { setError(res.message); return; }
      notify(res.message); invalidate();
    },
    onError: (e) => setError(String(e)),
  });
  return (
    <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={(e) => {
      e.preventDefault();
      if (!name.trim()) { setError("Nama wajib diisi."); return; }
      setError(""); save.mutate();
    }}>
      <Field label="Nama (kebab-case)">
        <input {...FIELDS.updateImageMetadata.name} aria-label="Nama aset" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Jenis aset">
        <select aria-label="Jenis aset" className={inputCls} value={kind}
          disabled={image.kind === "illustration"}
          onChange={(e) => setKind(e.target.value as typeof kind)}>
          <option value="image">image (masuk paket images)</option>
          <option value="source-sheet">source-sheet (untuk slicing, tidak dipaketkan)</option>
          <option value="illustration">illustration (SVG)</option>
        </select>
      </Field>
      <Field label="Alt text (wajib kecuali decorative)">
        <input {...FIELDS.updateImageMetadata.alt} aria-label="Alt text aset" className={inputCls} value={alt} onChange={(e) => setAlt(e.target.value)} />
      </Field>
      <label className="flex items-end gap-2 pb-2 text-sm font-medium">
        <input type="checkbox" checked={decorative} onChange={(e) => setDecorative(e.target.checked)} className="h-5 w-5" />
        Decorative (alt kosong disengaja)
      </label>
      <Field label="Tag (pisah koma)">
        <input aria-label="Tag aset" className={inputCls} value={tags} onChange={(e) => setTags(e.target.value)} />
      </Field>
      <Field label="Kategori (pisah koma)">
        <input aria-label="Kategori aset" className={inputCls} value={categories} onChange={(e) => setCategories(e.target.value)} />
      </Field>
      <Field label="Lisensi (unknown memblokir license gate)">
        <input {...FIELDS.updateImageMetadata.license} aria-label="Lisensi aset" className={inputCls} value={license} onChange={(e) => setLicense(e.target.value)} />
      </Field>
      <Field label="Sumber">
        <input {...FIELDS.updateImageMetadata.source} aria-label="Sumber aset" className={inputCls} value={source} onChange={(e) => setSource(e.target.value)} />
      </Field>
      <Field label="Penulis">
        <input {...FIELDS.updateImageMetadata.author} aria-label="Penulis aset" className={inputCls} value={author} onChange={(e) => setAuthor(e.target.value)} />
      </Field>
      {error && <p role="alert" className="text-sm font-medium text-[var(--err)] sm:col-span-2">{error}</p>}
      <div className="sm:col-span-2">
        <button type="submit" className={primaryCls} disabled={save.isPending}>
          {save.isPending ? "Menyimpan…" : "Simpan metadata"}
        </button>
      </div>
    </form>
  );
}

// ---------- Slicing sheet (§5) ----------

function SlicingTool({
  image, invalidate, notify,
}: { image: ImageRecord; invalidate: () => void; notify: (m: string) => void }) {
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  const [margin, setMargin] = useState(0);
  const [gutter, setGutter] = useState(0);
  const [boxes, setBoxes] = useState<SliceBox[]>(() => gridBoxes(image.width, image.height, 3, 3, 0, 0));
  const [names, setNames] = useState<string[]>([]);
  const [autoCrop, setAutoCrop] = useState(true);
  const [padding, setPadding] = useState(12);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const original = originalOf(image);

  const applyGrid = () => {
    const next = gridBoxes(image.width, image.height, rows, cols, margin, gutter);
    setBoxes(next);
    setNames(next.map((_, i) => `${image.name}-${String(i + 1).padStart(2, "0")}`));
  };
  const applyAuto = async () => {
    if (!original) return;
    setBusy("Mendeteksi kotak (estimasi latar tepi → komponen terhubung)…");
    setError("");
    try {
      const pixels = await pixelsFromDataUrl(original);
      const found = autoDetectBoxes(pixels);
      if (!found.length) {
        setError("Auto-detect tidak menemukan objek. Coba mode grid atau periksa latar sheet.");
        return;
      }
      setBoxes(found);
      setNames(found.map((_, i) => `${image.name}-${String(i + 1).padStart(2, "0")}`));
      notify(`Auto-detect menemukan ${found.length} kotak.`);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  };
  useEffect(() => {
    setNames(boxes.map((_, i) => names[i] ?? `${image.name}-${String(i + 1).padStart(2, "0")}`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxes.length]);

  const updateBox = (idx: number, patch: Partial<SliceBox>) =>
    setBoxes((prev) => prev.map((b, i) => (i === idx ? { ...b, ...patch } : b)));

  const save = async () => {
    if (!original || !boxes.length) return;
    setBusy("Memotong & menganalisis hasil…");
    setError("");
    try {
      const pixels = await pixelsFromDataUrl(original);
      const items = [];
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        if (!box) continue;
        setBusy(`Memotong ${i + 1}/${boxes.length}…`);
        let piece = cropPixels(pixels, box, 0);
        if (autoCrop) {
          const cleared = removePlainBackground(piece, {
            tolerance: 42, feather: 18, keepShadow: false, deSpill: true,
          });
          const bounds = alphaBounds(cleared);
          piece = bounds ? cropPixels(cleared, bounds, padding) : cropPixels(piece, { x: 0, y: 0, w: piece.width, h: piece.height }, padding);
        } else if (padding > 0) {
          piece = cropPixels(piece, { x: 0, y: 0, w: piece.width, h: piece.height }, padding);
        }
        const prepared = await prepareFromPixels(piece);
        items.push({
          name: names[i] ?? `${image.name}-${String(i + 1).padStart(2, "0")}`,
          kind: "image" as const,
          alt: "",
          decorative: false,
          tags: image.tags, categories: image.categories,
          license: image.license, source: `slice:${image.name}`, author: image.author,
          width: prepared.width, height: prepared.height, mime: prepared.mime,
          variants: prepared.variants, analysis: prepared.analysis as unknown as Record<string, unknown>,
          sourceAssetId: image.id,
        });
      }
      const res = await api.importImages({
        jobType: "slicing-sheet",
        jobDetail: `Sheet ${image.name} dipotong jadi ${items.length} aset (auto-crop ${autoCrop ? "ya" : "tidak"}, padding ${padding}px)`,
        items,
      });
      const failed = (res.report as { name: string; status: string; messages: string[] }[])
        .filter((r) => r.status === "error");
      notify(res.message);
      if (failed.length) setError(failed.map((f) => `${f.name}: ${f.messages.join(" ")}`).join(" "));
      invalidate();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="mt-4 space-y-4">
      <p className="text-sm text-[var(--dim)]">
        Potong sheet jadi aset gambar terpisah dengan lineage ke sheet ini. Original sheet tidak berubah.
        Auto-crop menghapus latar polos lalu memangkas ke isi + padding seragam (hasil transparan).
      </p>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Baris grid">
          <input aria-label="Baris grid slicing" type="number" min={1} max={12} className={inputCls}
            value={rows} onChange={(e) => setRows(Math.max(1, Number(e.target.value) || 1))} />
        </Field>
        <Field label="Kolom grid">
          <input aria-label="Kolom grid slicing" type="number" min={1} max={12} className={inputCls}
            value={cols} onChange={(e) => setCols(Math.max(1, Number(e.target.value) || 1))} />
        </Field>
        <Field label="Margin (px)">
          <input aria-label="Margin slicing" type="number" min={0} className={inputCls}
            value={margin} onChange={(e) => setMargin(Math.max(0, Number(e.target.value) || 0))} />
        </Field>
        <Field label="Gutter (px)">
          <input aria-label="Gutter slicing" type="number" min={0} className={inputCls}
            value={gutter} onChange={(e) => setGutter(Math.max(0, Number(e.target.value) || 0))} />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnCls} onClick={applyGrid}>Terapkan grid {rows}×{cols}</button>
        <button type="button" className={btnCls} disabled={Boolean(busy)} onClick={() => void applyAuto()}>
          Auto-detect kotak
        </button>
        <button type="button" className={btnCls}
          onClick={() => setBoxes((prev) => [...prev, { x: 0, y: 0, w: Math.round(image.width / 4), h: Math.round(image.height / 4) }])}>
          Tambah kotak
        </button>
        <span className="self-center text-sm text-[var(--dim)]">{boxes.length} kotak</span>
      </div>

      {original && (
        <div className="relative overflow-hidden rounded-lg border border-[var(--border)]">
          <img src={original} alt={`Sheet ${image.name} dengan overlay kotak potong`} className="block w-full" />
          {boxes.map((box, i) => (
            <div key={i} aria-hidden="true"
              className="absolute border-2 border-[var(--accent)] bg-[var(--accent)]/10"
              style={{
                left: `${(box.x / image.width) * 100}%`,
                top: `${(box.y / image.height) * 100}%`,
                width: `${(box.w / image.width) * 100}%`,
                height: `${(box.h / image.height) * 100}%`,
              }}>
              <span className="bg-[var(--accent)] px-1 text-[10px] font-bold text-[var(--on-accent)]">{i + 1}</span>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2">
        {boxes.map((box, i) => (
          <div key={i} className="grid grid-cols-2 items-end gap-2 rounded-lg border border-[var(--border)] p-2 sm:grid-cols-6">
            <Field label={`Nama kotak ${i + 1}`}>
              <input aria-label={`Nama hasil potong ${i + 1}`} className={inputCls}
                value={names[i] ?? ""} onChange={(e) => setNames((prev) => prev.map((n, j) => (j === i ? e.target.value : n)))} />
            </Field>
            {(["x", "y", "w", "h"] as const).map((key) => (
              <Field key={key} label={key.toUpperCase()}>
                <input aria-label={`Kotak ${i + 1} ${key}`} type="number" className={inputCls}
                  value={box[key]} onChange={(e) => updateBox(i, { [key]: Number(e.target.value) || 0 })} />
              </Field>
            ))}
            <button type="button" className={btnCls}
              onClick={() => setBoxes((prev) => prev.filter((_, j) => j !== i))}>
              Hapus kotak {i + 1}
            </button>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={autoCrop} onChange={(e) => setAutoCrop(e.target.checked)} className="h-5 w-5" />
          Auto-crop + hapus latar polos
        </label>
        <Field label="Padding seragam (px)">
          <input aria-label="Padding hasil potong" type="number" min={0} max={128} className={inputCls}
            value={padding} onChange={(e) => setPadding(Math.max(0, Number(e.target.value) || 0))} />
        </Field>
        <button type="button" className={primaryCls} disabled={Boolean(busy) || !boxes.length}
          onClick={() => void save()}>
          {busy || `Simpan ${boxes.length} hasil potong`}
        </button>
      </div>
      {busy && <p role="status" className="text-sm text-[var(--dim)]">{busy}</p>}
      {error && <p role="alert" className="text-sm font-medium text-[var(--err)]">{error}</p>}
    </div>
  );
}

// ---------- Hapus latar (§6) ----------

function BgRemoveTool({
  image, invalidate, notify,
}: { image: ImageRecord; invalidate: () => void; notify: (m: string) => void }) {
  const [tolerance, setTolerance] = useState(42);
  const [feather, setFeather] = useState(18);
  const [keepShadow, setKeepShadow] = useState(false);
  const [autoCrop, setAutoCrop] = useState(true);
  const [padding, setPadding] = useState(12);
  const [preview, setPreview] = useState("");
  const [name, setName] = useState(`${image.name}-tanpa-latar`);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const original = originalOf(image);

  const run = async (): Promise<string> => {
    if (!original) throw new Error("Original tidak ditemukan.");
    const pixels = await pixelsFromDataUrl(original);
    let result = removePlainBackground(pixels, { tolerance, feather, keepShadow, deSpill: true });
    if (autoCrop) {
      const bounds = alphaBounds(result);
      if (bounds) result = cropPixels(result, bounds, padding);
    }
    return encodePixels(result, "png");
  };
  const doPreview = async () => {
    setBusy("Menghapus latar (flood-fill dari tepi)…");
    setError("");
    try {
      setPreview(await run());
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  };
  const save = async () => {
    setBusy("Menyimpan hasil hapus latar…");
    setError("");
    try {
      const dataUrl = preview || (await run());
      const pixels = await pixelsFromDataUrl(dataUrl);
      const prepared = await prepareFromPixels(pixels);
      const res = await api.importImages({
        jobType: "hapus-latar",
        jobDetail: `Latar ${image.name} dihapus (toleransi ${tolerance}, feather ${feather}, bayangan ${keepShadow ? "dipertahankan" : "dihapus"})`,
        items: [{
          name, kind: "image", alt: image.alt, decorative: image.decorative,
          tags: image.tags, categories: image.categories,
          license: image.license, source: `hapus-latar:${image.name}`, author: image.author,
          width: prepared.width, height: prepared.height, mime: prepared.mime,
          variants: prepared.variants, analysis: prepared.analysis as unknown as Record<string, unknown>,
          sourceAssetId: image.id,
        }],
      });
      notify(res.message);
      const failed = (res.report as { status: string; messages: string[] }[]).filter((r) => r.status === "error");
      if (failed.length) setError(failed.flatMap((f) => f.messages).join(" "));
      invalidate();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="mt-4 space-y-4">
      <div className="rounded-lg bg-[var(--warn-bg)] p-3 text-sm text-[var(--warn)]">
        Batasan jujur: hanya latar <strong>polos</strong> (flood-fill dari tepi + feather + de-spill).
        Bayangan lembut bisa tersisa atau ikut terpotong — pilih opsi bayangan di bawah.
        Latar kompleks tidak didukung dan tidak ada fallback diam-diam; hasilnya tidak diklaim sempurna.
        Original selalu disimpan; hasil adalah aset baru dengan lineage.
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`Toleransi warna latar: ${tolerance}`}>
          <input aria-label="Toleransi hapus latar" type="range" min={4} max={140} className="w-full"
            value={tolerance} onChange={(e) => setTolerance(Number(e.target.value))} />
        </Field>
        <Field label={`Feather tepi: ${feather}`}>
          <input aria-label="Feather hapus latar" type="range" min={0} max={80} className="w-full"
            value={feather} onChange={(e) => setFeather(Number(e.target.value))} />
        </Field>
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={keepShadow} onChange={(e) => setKeepShadow(e.target.checked)} className="h-5 w-5" />
          Pertahankan bayangan lembut (sebagai hitam semi-transparan)
        </label>
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={autoCrop} onChange={(e) => setAutoCrop(e.target.checked)} className="h-5 w-5" />
          Auto-crop ke isi
        </label>
        <Field label="Padding (px)">
          <input aria-label="Padding hapus latar" type="number" min={0} max={128} className={inputCls}
            value={padding} onChange={(e) => setPadding(Math.max(0, Number(e.target.value) || 0))} />
        </Field>
        <Field label="Nama aset hasil">
          <input {...FIELDS.importImages.items.name} aria-label="Nama hasil hapus latar" className={inputCls} value={name}
            onChange={(e) => setName(e.target.value)} />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnCls} disabled={Boolean(busy)} onClick={() => void doPreview()}>
          Pratinjau di papan catur
        </button>
        <button type="button" className={primaryCls} disabled={Boolean(busy) || !name.trim()}
          onClick={() => void save()}>
          Simpan sebagai aset baru
        </button>
      </div>
      {busy && <p role="status" className="text-sm text-[var(--dim)]">{busy}</p>}
      {error && <p role="alert" className="text-sm font-medium text-[var(--err)]">{error}</p>}
      {preview && (
        <div className="checker flex max-h-96 items-center justify-center overflow-hidden rounded-lg border border-[var(--border)] p-2">
          <img src={preview} alt={`Hasil hapus latar ${image.name} di atas papan catur`}
            className="max-h-92 max-w-full object-contain" />
        </div>
      )}
    </div>
  );
}

// ---------- Vectorize (§7) ----------

const VECTOR_PRESETS = {
  "icon-flat": { colors: 6, detail: 7, smoothing: 2, removeBackground: true },
  logo: { colors: 4, detail: 8, smoothing: 3, removeBackground: true },
  "line-art": { colors: 2, detail: 8, smoothing: 1, removeBackground: true },
} as const;

interface VectorResult {
  svg: string;
  pathCount: number;
  palette: string[];
  mono: boolean;
  svgBytes: number;
  webpBytes: number;
  diffRatio: number;
  previewPng: string;
  viewBox: string;
}

function VectorizeTool({
  image, collections, invalidate, notify,
}: {
  image: ImageRecord;
  collections: CollectionRecord[];
  invalidate: () => void;
  notify: (m: string) => void;
}) {
  const [preset, setPreset] = useState<keyof typeof VECTOR_PRESETS>("icon-flat");
  const [colors, setColors] = useState(6);
  const [detail, setDetail] = useState(7);
  const [smoothing, setSmoothing] = useState(2);
  const [removeBg, setRemoveBg] = useState(true);
  const [result, setResult] = useState<VectorResult | null>(null);
  const [name, setName] = useState(image.name);
  const [collectionId, setCollectionId] = useState(collections[0]?.id ?? "");
  const [autofix, setAutofix] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const original = originalOf(image);

  const applyPreset = (p: keyof typeof VECTOR_PRESETS) => {
    setPreset(p);
    const cfg = VECTOR_PRESETS[p];
    setColors(cfg.colors); setDetail(cfg.detail);
    setSmoothing(cfg.smoothing); setRemoveBg(cfg.removeBackground);
  };

  const run = async () => {
    if (!original) return;
    setBusy("Vectorize: kuantisasi warna → trace kontur…");
    setError("");
    try {
      const pixels = await pixelsFromDataUrl(original);
      const traced = vectorizeImage(pixels, {
        colors, detail, smoothing, removeBackground: removeBg,
      });
      const svg = serializeSvg({
        name: image.name, style: traced.mono ? "fill" : "multicolor",
        viewBox: traced.viewBox, node: traced.node,
        metadata: { tags: [], categories: [], aliases: [], license: "", source: "", author: "", deprecated: null },
      });
      const previewPng = await svgToPngDataUrl(svg, traced.width, traced.height);
      const [rendered, originalSmall] = await Promise.all([
        pixelsFromDataUrl(previewPng),
        pixelsFromDataUrl(original, Math.max(traced.width, traced.height)),
      ]);
      const compareOriginal = removeBg
        ? removePlainBackground(originalSmall, { tolerance: 42, feather: 18, keepShadow: false, deSpill: true })
        : originalSmall;
      const webp = await encodePixels(originalSmall, "webp");
      setResult({
        svg, pathCount: traced.pathCount, palette: traced.palette, mono: traced.mono,
        svgBytes: new TextEncoder().encode(svg).length,
        webpBytes: dataUrlBytes(webp),
        diffRatio: pixelDiffRatio(rendered, compareOriginal),
        previewPng, viewBox: traced.viewBox,
      });
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  };

  const accept = async (mode: "icon" | "illustration") => {
    if (!result) return;
    setBusy(`Menyimpan sebagai ${mode === "icon" ? "ikon" : "ilustrasi"} (sanitizer + linter)…`);
    setError("");
    try {
      const res = await api.acceptVectorized({
        imageId: image.id, mode,
        collectionId: mode === "icon" ? collectionId : undefined,
        name: name.trim(), svg: result.svg, autofix,
        detail: `Preset ${preset}, ${colors} warna, detail ${detail}, smoothing ${smoothing}, hapus latar ${removeBg ? "ya" : "tidak"} → ${result.pathCount} path, diff ${(result.diffRatio * 100).toFixed(1)}%`,
        thumbnailDataUrl: result.previewPng,
      });
      notify(res.message);
      if (!res.ok) setError(res.message);
      else setResult(null);
      invalidate();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  };

  const warnings: string[] = [];
  if (result) {
    if (result.pathCount > 300) warnings.push(`${result.pathCount} path — banyak; naikkan smoothing atau turunkan detail/warna.`);
    if (result.svgBytes > 100_000) warnings.push(`SVG ${formatBytes(result.svgBytes)} melebihi ambang 100 KB.`);
    if (result.diffRatio > 0.15) warnings.push(`Diff visual ${(result.diffRatio * 100).toFixed(1)}% — hasil jauh dari original; pertimbangkan keep-raster.`);
    if (result.svgBytes > result.webpBytes) warnings.push("SVG lebih besar dari WebP pada ukuran sama — raster mungkin lebih ringkas.");
  }

  return (
    <div className="mt-4 space-y-4">
      <p className="text-sm text-[var(--dim)]">
        Tracer in-browser: kuantisasi warna → kontur per wilayah warna (marching-squares) → path SVG sungguhan
        {result?.mono ? " (mono → currentColor)" : ""}. Bukan membungkus raster dalam {"<image>"}.
        Hasil tidak tersimpan sebelum kamu menerima; tolak = dibuang.
      </p>
      <div className="flex flex-wrap gap-1" role="tablist" aria-label="Preset vectorize">
        {(Object.keys(VECTOR_PRESETS) as (keyof typeof VECTOR_PRESETS)[]).map((p) => (
          <button key={p} type="button" role="tab" aria-selected={preset === p}
            onClick={() => applyPreset(p)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${preset === p ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface2)]"}`}>
            {p}
          </button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label={`Jumlah warna: ${colors}`}>
          <input aria-label="Jumlah warna vectorize" type="range" min={2} max={32} className="w-full"
            value={colors} onChange={(e) => setColors(Number(e.target.value))} />
        </Field>
        <Field label={`Detail: ${detail}`}>
          <input aria-label="Detail vectorize" type="range" min={1} max={10} className="w-full"
            value={detail} onChange={(e) => setDetail(Number(e.target.value))} />
        </Field>
        <Field label={`Smoothing: ${smoothing}`}>
          <input aria-label="Smoothing vectorize" type="range" min={0} max={5} className="w-full"
            value={smoothing} onChange={(e) => setSmoothing(Number(e.target.value))} />
        </Field>
        <label className="flex items-end gap-2 pb-2 text-sm font-medium">
          <input type="checkbox" checked={removeBg} onChange={(e) => setRemoveBg(e.target.checked)} className="h-5 w-5" />
          Hapus latar polos dulu
        </label>
      </div>
      <button type="button" className={primaryCls} disabled={Boolean(busy)} onClick={() => void run()}>
        {busy || "Vectorize & bandingkan"}
      </button>
      {error && <p role="alert" className="text-sm font-medium text-[var(--err)]">{error}</p>}

      {result && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <figure>
              <div className="checker flex h-64 items-center justify-center overflow-hidden rounded-lg border border-[var(--border)] p-2">
                {original && <img src={original} alt={`Original ${image.name}`} className="max-h-full max-w-full object-contain" />}
              </div>
              <figcaption className="mt-1 text-center text-sm font-medium">
                Original raster · WebP {formatBytes(result.webpBytes)}
              </figcaption>
            </figure>
            <figure>
              <div className="checker flex h-64 items-center justify-center overflow-hidden rounded-lg border border-[var(--border)] p-2">
                <img src={result.previewPng} alt={`Hasil vectorize ${image.name}`} className="max-h-full max-w-full object-contain" />
              </div>
              <figcaption className="mt-1 text-center text-sm font-medium">
                Hasil SVG · {formatBytes(result.svgBytes)} · {result.pathCount} path
              </figcaption>
            </figure>
          </div>
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <div><dt className="text-[var(--dim)]">Ukuran SVG</dt><dd className="font-semibold">{formatBytes(result.svgBytes)}</dd></div>
            <div><dt className="text-[var(--dim)]">Ukuran WebP</dt><dd className="font-semibold">{formatBytes(result.webpBytes)}</dd></div>
            <div><dt className="text-[var(--dim)]">Jumlah path</dt><dd className="font-semibold">{result.pathCount}</dd></div>
            <div><dt className="text-[var(--dim)]">Diff visual</dt><dd className="font-semibold">{(result.diffRatio * 100).toFixed(1)}% piksel berbeda</dd></div>
          </dl>
          <p className="flex flex-wrap items-center gap-1 text-sm">
            Palet: {result.palette.map((c) => (
              <span key={c} className="inline-flex items-center gap-1">
                <span className="inline-block h-4 w-4 rounded border border-[var(--border)]" style={{ background: c }} />
                <code className="text-xs">{c}</code>
              </span>
            ))}
            {result.mono && <Badge tone="ok">mono → currentColor</Badge>}
          </p>
          {warnings.length > 0 && (
            <div className="rounded-lg bg-[var(--warn-bg)] p-3 text-sm text-[var(--warn)]" role="alert">
              {warnings.map((w, i) => <p key={i}>Peringatan: {w}</p>)}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Nama hasil (kebab-case)">
              <input {...FIELDS.acceptVectorized.name} aria-label="Nama hasil vectorize" className={inputCls} value={name}
                onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Koleksi tujuan (bila jadi ikon)">
              <select aria-label="Koleksi tujuan ikon vectorize" className={inputCls} value={collectionId}
                onChange={(e) => setCollectionId(e.target.value)}>
                {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <label className="flex items-end gap-2 pb-2 text-sm font-medium">
              <input type="checkbox" checked={autofix} onChange={(e) => setAutofix(e.target.checked)} className="h-5 w-5" />
              Auto-fix lint (skala grid dll.)
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primaryCls} disabled={Boolean(busy) || !name.trim()}
              onClick={() => void accept("icon")}>
              Terima sebagai ikon
            </button>
            <button type="button" className={btnCls} disabled={Boolean(busy) || !name.trim()}
              onClick={() => void accept("illustration")}>
              Terima sebagai ilustrasi
            </button>
            <button type="button" className={btnCls} disabled={Boolean(busy)}
              onClick={() => { setResult(null); notify("Hasil vectorize ditolak dan dibuang; tidak ada yang tersimpan."); }}>
              Tolak (buang)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Impor gambar & ilustrasi ----------

interface StagedImage extends PreparedImage {
  key: string;
  editedName: string;
  kind: "image" | "source-sheet";
  alt: string;
}

export function ImageImport({
  invalidate, notify,
}: { invalidate: () => void; notify: (m: string) => void }) {
  const [staged, setStaged] = useState<StagedImage[]>([]);
  const [license, setLicense] = useState("unknown");
  const [source, setSource] = useState("");
  const [author, setAuthor] = useState("");
  const [tags, setTags] = useState("");
  const [categories, setCategories] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [report, setReport] = useState<{ name: string; status: string; messages: string[] }[] | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [avifOk, setAvifOk] = useState<boolean | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { void browserSupportsAvif().then(setAvifOk); }, []);
  const split = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

  const addFiles = async (files: File[]) => {
    setError("");
    const notes: string[] = [];
    const next: StagedImage[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!file) continue;
      setBusy(`Menyiapkan ${i + 1}/${files.length}: ${file.name} (magic bytes, varian, analyzer)…`);
      try {
        const prepared = await prepareImageFile(file);
        next.push({
          ...prepared,
          key: `${file.name}:${Math.random()}`,
          editedName: normalizeKebab(file.name),
          kind: "image",
          alt: "",
        });
      } catch (e) {
        notes.push(e instanceof Error ? e.message : String(e));
      }
    }
    setBusy("");
    if (next.length) setStaged((prev) => [...prev, ...next].slice(0, 60));
    if (notes.length) setError(notes.join(" "));
    if (next.length) notify(`${next.length} gambar siap ditinjau sebelum impor.`);
  };

  const runImport = async () => {
    setBusy("Menyimpan aset gambar…");
    setError("");
    try {
      const res = await api.importImages({
        jobType: "impor-gambar",
        jobDetail: `Impor ${staged.length} gambar: validasi magic bytes, varian web/thumbnail Canvas, analyzer`,
        items: staged.map((s) => ({
          name: s.editedName, kind: s.kind, alt: s.alt, decorative: false,
          tags: split(tags), categories: split(categories),
          license, source, author,
          width: s.width, height: s.height, mime: s.mime,
          variants: s.variants, analysis: s.analysis as unknown as Record<string, unknown>, sourceAssetId: null,
        })),
      });
      setReport(res.report as { name: string; status: string; messages: string[] }[]);
      notify(res.message);
      if (res.ok) setStaged([]);
      invalidate();
    } catch (e) {
      setError(`Impor gagal: ${String(e)}`);
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-[var(--dim)]">
        Pipeline per gambar: validasi magic bytes (bukan hanya ekstensi) → batas ukuran/dimensi anti
        decompression-bomb → varian original (immutable) + web WebP 1x/2x + thumbnail via Canvas
        (EXIF sensitif hilang) → analyzer (kelas + rekomendasi). Batas: 10 MB/file, 8192px/sisi,
        40 megapiksel, total simpan maks 14 MB per aset di IndexedDB browser.
        {avifOk === false && " Browser ini tidak bisa encode AVIF — format AVIF ditandai tidak tersedia."}
        {avifOk === true && " Browser ini mendukung encode AVIF."}
      </p>
      <div
        role="button" tabIndex={0}
        aria-label="Dropzone impor gambar"
        onClick={() => fileRef.current?.click()}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") fileRef.current?.click(); }}
        onDragOver={(e: DragEvent) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e: DragEvent) => {
          e.preventDefault(); setDragOver(false);
          void addFiles(Array.from(e.dataTransfer.files));
        }}
        className={`rounded-lg border-2 border-dashed p-8 text-center ${dragOver ? "border-[var(--accent)] bg-[var(--surface2)]" : "border-[var(--border)] bg-[var(--surface)]"}`}
      >
        <p className="font-bold">Tarik &amp; letakkan gambar PNG/JPG/WebP/AVIF (banyak sekaligus)</p>
        <p className="mt-1 text-sm text-[var(--dim)]">atau klik untuk memilih file.</p>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/avif"
          multiple className="hidden" aria-label="Pilih file gambar"
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            void addFiles(Array.from(e.target.files ?? []));
            e.target.value = "";
          }} />
      </div>
      {busy && <p role="status" className="text-sm text-[var(--dim)]">{busy}</p>}
      {error && <p role="alert" className="text-sm font-medium text-[var(--err)]">{error}</p>}

      <section aria-label="Metadata impor gambar" className="panel">
        <h2 className="section-title">Metadata untuk impor ini</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Lisensi (unknown memblokir license gate)">
            <input {...FIELDS.importImages.items.license} aria-label="Lisensi impor gambar" className={inputCls} value={license} onChange={(e) => setLicense(e.target.value)} />
          </Field>
          <Field label="Sumber">
            <input {...FIELDS.importImages.items.source} aria-label="Sumber impor gambar" className={inputCls} value={source} onChange={(e) => setSource(e.target.value)} placeholder="mis. hasil slicing sheet 3D milik sendiri" />
          </Field>
          <Field label="Penulis">
            <input {...FIELDS.importImages.items.author} aria-label="Penulis impor gambar" className={inputCls} value={author} onChange={(e) => setAuthor(e.target.value)} />
          </Field>
          <Field label="Tag (pisah koma)">
            <input aria-label="Tag impor gambar" className={inputCls} value={tags} onChange={(e) => setTags(e.target.value)} />
          </Field>
          <Field label="Kategori (pisah koma)">
            <input aria-label="Kategori impor gambar" className={inputCls} value={categories} onChange={(e) => setCategories(e.target.value)} />
          </Field>
        </div>
      </section>

      {staged.length > 0 && (
        <section aria-label="Tinjau gambar siap impor" className="panel">
          <h2 className="section-title">Siap impor ({staged.length})</h2>
          <div className="mt-3 space-y-3">
            {staged.map((s, idx) => (
              <div key={s.key} className="grid gap-3 rounded-lg border border-[var(--border)] p-3 sm:grid-cols-[112px_1fr]">
                <div className="checker flex h-28 items-center justify-center overflow-hidden rounded-lg border border-[var(--border)]">
                  <img src={s.variants.find((v) => v.kind === "thumbnail")?.dataUrl}
                    alt={s.alt || s.editedName} className="max-h-full max-w-full object-contain" />
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Field label="Nama (kebab-case)">
                    <input aria-label={`Nama gambar ${idx + 1}`} className={inputCls} value={s.editedName}
                      onChange={(e) => setStaged((prev) => prev.map((x, j) => (j === idx ? { ...x, editedName: e.target.value } : x)))} />
                  </Field>
                  <Field label="Jenis aset">
                    <select aria-label={`Jenis gambar ${idx + 1}`} className={inputCls} value={s.kind}
                      onChange={(e) => setStaged((prev) => prev.map((x, j) => (j === idx ? { ...x, kind: e.target.value as StagedImage["kind"] } : x)))}>
                      <option value="image">image</option>
                      <option value="source-sheet">source-sheet (untuk slicing)</option>
                    </select>
                  </Field>
                  <Field label="Alt text">
                    <input aria-label={`Alt gambar ${idx + 1}`} className={inputCls} value={s.alt}
                      onChange={(e) => setStaged((prev) => prev.map((x, j) => (j === idx ? { ...x, alt: e.target.value } : x)))} />
                  </Field>
                  <p className="self-end text-sm text-[var(--dim)]">
                    {s.width}×{s.height} · {s.analysis.class} → {s.analysis.recommendation} ·{" "}
                    varian {s.variants.map((v) => `${v.kind} ${formatBytes(v.bytes)}`).join(", ")}
                  </p>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={primaryCls} disabled={Boolean(busy)} onClick={() => void runImport()}>
              Impor {staged.length} gambar
            </button>
            <button type="button" className={btnCls} onClick={() => setStaged([])}>Kosongkan daftar</button>
          </div>
        </section>
      )}

      {report && (
        <section aria-label="Laporan impor gambar" className="panel">
          <h2 className="section-title">Laporan impor</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {report.map((r, i) => (
              <li key={i}>
                <Badge tone={r.status === "ok" ? "ok" : "err"}>{r.status}</Badge>{" "}
                <span className="font-medium">{r.name}</span>
                {r.messages.length > 0 && <span className="text-[var(--dim)]"> — {r.messages.join(" ")}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

interface StagedIllustration {
  key: string;
  name: string;
  svg: string;
  alt: string;
  removed: string[];
  ok: boolean;
  messages: string[];
}

export function IllustrationImport({
  invalidate, notify,
}: { invalidate: () => void; notify: (m: string) => void }) {
  const [staged, setStaged] = useState<StagedIllustration[]>([]);
  const [license, setLicense] = useState("unknown");
  const [source, setSource] = useState("");
  const [author, setAuthor] = useState("");
  const [tags, setTags] = useState("");
  const [pasteName, setPasteName] = useState("");
  const [pasteCode, setPasteCode] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [report, setReport] = useState<{ name: string; status: string; messages: string[]; removed: string[] }[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const split = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

  const stage = (name: string, svg: string) => {
    const ingested = ingestSvg(svg, { precision: 3, defaultStyle: "multicolor" });
    setStaged((prev) => [...prev, {
      key: `${name}:${Math.random()}`,
      name: normalizeKebab(name), svg, alt: "",
      removed: ingested.removed, ok: ingested.ok,
      messages: ingested.ok ? [] : ingested.errors,
    }].slice(0, 60));
  };
  const addFiles = async (files: File[]) => {
    for (const file of files) {
      if (/\.svg$/i.test(file.name)) stage(file.name, await file.text());
      else setError(`${file.name}: bukan .svg, dilewati.`);
    }
  };
  const runImport = async () => {
    setBusy("Menyimpan ilustrasi (sanitizer)…");
    setError("");
    try {
      const items = [];
      for (const s of staged.filter((x) => x.ok)) {
        const ingested = ingestSvg(s.svg, { precision: 3, defaultStyle: "multicolor" });
        let thumbnailDataUrl: string | undefined;
        if (ingested.ok) {
          try {
            const clean = serializeSvg({
              name: s.name, style: "multicolor", viewBox: ingested.viewBox, node: ingested.node,
              metadata: { tags: [], categories: [], aliases: [], license: "", source: "", author: "", deprecated: null },
            });
            thumbnailDataUrl = await svgToPngDataUrl(clean, 256, 256);
          } catch { thumbnailDataUrl = undefined; }
        }
        items.push({
          name: s.name, svg: s.svg, alt: s.alt, decorative: false,
          tags: split(tags), categories: [], license, source, author, thumbnailDataUrl,
        });
      }
      const res = await api.importIllustrations({ items });
      setReport(res.report as { name: string; status: string; messages: string[]; removed: string[] }[]);
      notify(res.message);
      if (res.ok) setStaged([]);
      invalidate();
    } catch (e) {
      setError(`Impor ilustrasi gagal: ${String(e)}`);
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-[var(--dim)]">
        Ilustrasi SVG non-ikon (besar/berwarna) lewat sanitizer allowlist yang sama dengan ikon,
        linter relaks (multicolor diizinkan). Disimpan sebagai IconNode, masuk paket images sebagai svg/&lt;nama&gt;.svg.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryCls} onClick={() => fileRef.current?.click()}>
          Pilih file .svg ilustrasi
        </button>
        <input ref={fileRef} type="file" accept=".svg,image/svg+xml" multiple className="hidden"
          aria-label="Pilih file ilustrasi SVG"
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            void addFiles(Array.from(e.target.files ?? []));
            e.target.value = "";
          }} />
      </div>
      <section aria-label="Tempel ilustrasi SVG" className="panel">
        <h2 className="section-title">Tempel kode SVG ilustrasi</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Nama (kebab-case)">
            <input aria-label="Nama ilustrasi tempel" className={inputCls} value={pasteName}
              onChange={(e) => setPasteName(e.target.value)} placeholder="mis. hero-illustration" />
          </Field>
          <Field label="Kode SVG">
            <textarea aria-label="Tempel kode ilustrasi SVG" spellCheck={false}
              className="mono min-h-24 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-xs"
              value={pasteCode} onChange={(e) => setPasteCode(e.target.value)}
              placeholder={'<svg viewBox="0 0 400 300">…</svg>'} />
          </Field>
        </div>
        <button type="button" className={`${btnCls} mt-3`} disabled={!pasteCode.trim()}
          onClick={() => {
            stage(pasteName || `ilustrasi-${staged.length + 1}`, pasteCode);
            setPasteCode(""); setPasteName("");
          }}>
          Tambahkan ke daftar tinjau
        </button>
      </section>
      <section aria-label="Metadata impor ilustrasi" className="panel">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Lisensi">
            <input aria-label="Lisensi ilustrasi" className={inputCls} value={license} onChange={(e) => setLicense(e.target.value)} />
          </Field>
          <Field label="Sumber">
            <input aria-label="Sumber ilustrasi" className={inputCls} value={source} onChange={(e) => setSource(e.target.value)} />
          </Field>
          <Field label="Penulis">
            <input aria-label="Penulis ilustrasi" className={inputCls} value={author} onChange={(e) => setAuthor(e.target.value)} />
          </Field>
          <Field label="Tag (pisah koma)">
            <input aria-label="Tag ilustrasi" className={inputCls} value={tags} onChange={(e) => setTags(e.target.value)} />
          </Field>
        </div>
      </section>
      {busy && <p role="status" className="text-sm text-[var(--dim)]">{busy}</p>}
      {error && <p role="alert" className="text-sm font-medium text-[var(--err)]">{error}</p>}
      {staged.length > 0 && (
        <section aria-label="Tinjau ilustrasi siap impor" className="panel">
          <h2 className="section-title">Siap impor ({staged.length})</h2>
          <ul className="mt-2 space-y-2 text-sm">
            {staged.map((s, idx) => (
              <li key={s.key} className="flex flex-wrap items-center gap-2">
                <Badge tone={s.ok ? "ok" : "err"}>{s.ok ? "lolos sanitasi" : "gagal"}</Badge>
                <input aria-label={`Nama ilustrasi ${idx + 1}`} className="w-48 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm"
                  value={s.name}
                  onChange={(e) => setStaged((prev) => prev.map((x, j) => (j === idx ? { ...x, name: e.target.value } : x)))} />
                <input aria-label={`Alt ilustrasi ${idx + 1}`} placeholder="alt text"
                  className="w-56 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm"
                  value={s.alt}
                  onChange={(e) => setStaged((prev) => prev.map((x, j) => (j === idx ? { ...x, alt: e.target.value } : x)))} />
                {s.removed.length > 0 && <span className="text-[var(--dim)]">dibuang: {s.removed.join(", ")}</span>}
                {s.messages.length > 0 && <span className="text-[var(--err)]">{s.messages.join(" ")}</span>}
              </li>
            ))}
          </ul>
          <button type="button" className={`${primaryCls} mt-4`} disabled={Boolean(busy) || !staged.some((s) => s.ok)}
            onClick={() => void runImport()}>
            Impor ilustrasi
          </button>
        </section>
      )}
      {report && (
        <section aria-label="Laporan impor ilustrasi" className="panel">
          <h2 className="section-title">Laporan impor</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {report.map((r, i) => (
              <li key={i}>
                <Badge tone={r.status === "ok" ? "ok" : r.status === "warning" ? "warn" : "err"}>{r.status}</Badge>{" "}
                <span className="font-medium">{r.name}</span>
                {r.messages.length > 0 && <span className="text-[var(--dim)]"> — {r.messages.join(" ")}</span>}
                {r.removed.length > 0 && <span className="text-[var(--dim)]"> · dibuang: {r.removed.join(", ")}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

// ---------- Detail paket images ----------

interface Gate { gate: string; status: string; detail: string }
interface ImagesPreview {
  ok: boolean; message: string; assetCount: number; gates: Gate[];
  diff: { added: string[]; removed: string[]; renamed: { from: string; to: string; aliasKept: boolean }[]; changed: string[] };
  suggestedBump: string; bumpReason: string; nextVersion: string; prevVersion: string;
  expectedFiles: string[];
}

function gateBadge(status: string) {
  if (status === "lolos") return <Badge tone="ok">lolos</Badge>;
  if (status === "gagal") return <Badge tone="err">gagal</Badge>;
  return <Badge tone="warn">peringatan</Badge>;
}

export function ImagesPackageDetail({
  pkg, images, releases, invalidate, notify, onEdit, onDelete, renderRelease,
}: {
  pkg: PackageRecord;
  images: ImageMetadata[];
  releases: { id: string; version: string; fileCount: number; generatorVersion: string; licenseOverride: boolean; createdAt: string; diff: ImagesPreview["diff"]; suggestedBump: string; overrideNote: string }[];
  invalidate: () => void;
  notify: (m: string) => void;
  onEdit: () => void;
  onDelete: () => void;
  renderRelease: (releaseId: string) => ReactNode;
}) {
  const [licenseOverride, setLicenseOverride] = useState(false);
  const [preview, setPreview] = useState<ImagesPreview | null>(null);
  const [version, setVersion] = useState("");
  const [overrideNote, setOverrideNote] = useState("");
  const [busy, setBusy] = useState("");
  const [buildResult, setBuildResult] = useState<{ ok: boolean; message: string; gates: Gate[]; stages: { stage: string; status: string; detail: string }[] } | null>(null);
  const [openReleaseId, setOpenReleaseId] = useState("");
  const [avifOk, setAvifOk] = useState<boolean | null>(null);
  const [selectedAssets, setSelectedAssets] = useState<ImageMetadata[]>([]);
  useEffect(() => { void browserSupportsAvif().then(setAvifOk); }, []);
  useEffect(() => {
    void api.getImagesMetadata({ imageIds: pkg.imageAssetIds ?? [] })
      .then((records) => setSelectedAssets(records as unknown as ImageMetadata[]));
  }, [pkg.id, pkg.imageAssetIds]);
  const assets = selectedAssets.length
    ? selectedAssets
    : (pkg.imageAssetIds ?? []).map((id) => images.find((image) => image.id === id)).filter((asset): asset is ImageMetadata => Boolean(asset));

  const doPreview = async () => {
    setBusy("Memeriksa gate, diff & semver…");
    try {
      const res = await api.previewImagesBuild({ packageId: pkg.id, licenseOverride });
      const p = res as unknown as ImagesPreview;
      setPreview(p);
      if (p.ok) setVersion(p.nextVersion);
      else notify(p.message);
    } catch (e) {
      notify(`Pratinjau build images gagal: ${String(e)}`);
    } finally {
      setBusy("");
    }
  };

  const doBuild = async () => {
    if (!preview?.ok) return;
    setBusy("Menghasilkan file gambar via Canvas…");
    try {
      if ((pkg.imageFormats ?? []).includes("avif") && !(await browserSupportsAvif())) {
        notify("Browser ini tidak mendukung encode AVIF. Hapus format avif dari konfigurasi paket — tidak dibuatkan file palsu.");
        setBusy("");
        return;
      }
      const files: { path: string; content: string }[] = [];
      const rasterAssets = assets.filter((a) => a.kind !== "illustration" && !a.deletedAt);
      let done = 0;
      const rasterDetails = new Map(await Promise.all(rasterAssets.map(async (asset) => [
        asset.id, await api.getImageDetail({ imageId: asset.id, payloadKinds: ["original"] }) as unknown as ImageRecord,
      ] as const)));
      for (const asset of rasterAssets) {
        const original = originalOf(rasterDetails.get(asset.id)!);
        if (!original) throw new Error(`Original ${asset.name} tidak ditemukan.`);
        const sizes = (pkg.imageSizes ?? [128, 256, 512]).filter((w) => w <= asset.width);
        const finalSizes = sizes.length ? sizes : [asset.width];
        for (const w of finalSizes) {
          for (const format of pkg.imageFormats ?? ["webp", "png"]) {
            setBusy(`Menghasilkan images/${asset.name}/${w}.${format} (${++done}/${preview.expectedFiles.length})…`);
            files.push({
              path: `images/${asset.name}/${w}.${format}`,
              content: await packageImageFile(original, w, format),
            });
          }
        }
      }
      setBusy("Server memvalidasi & membuat rilis immutable…");
      const res = await api.buildImagesRelease({
        packageId: pkg.id, version: version.trim(), licenseOverride, overrideNote, files,
      });
      setBuildResult(res as unknown as typeof buildResult);
      notify(res.message);
      invalidate();
      if (res.ok && res.releaseId) setOpenReleaseId(res.releaseId);
    } catch (e) {
      notify(`Build images gagal: ${String(e)}`);
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="space-y-4">
      <section aria-label={`Paket images ${pkg.name}`} className="panel">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="section-title mr-auto">{pkg.scope ? `@${pkg.scope}/` : ""}{pkg.name}</h2>
          <Badge tone="dim">images</Badge>
          <button type="button" className={btnCls} onClick={onEdit}>Edit konfigurasi</button>
          <button type="button" className={btnCls} onClick={onDelete}>Hapus paket</button>
        </div>
        <p className="mt-2 text-sm text-[var(--dim)]">
          {assets.length} aset · ukuran {(pkg.imageSizes ?? []).join("/")}px · format {(pkg.imageFormats ?? []).join("/")}
          {avifOk === false && (pkg.imageFormats ?? []).includes("avif") ? " (AVIF tidak didukung browser ini)" : ""}
          {" "}· baseUrl <code>{pkg.baseUrl || "./"}</code> · anggaran {formatBytes(pkg.budgetBytes ?? 5_000_000)} ·
          lisensi {pkg.license || "—"}. Wrapper React/Vue merender {"<picture>"} + srcset; aset tidak ditanam di JS.
          Angular untuk images menyusul sesuai dokumen.
        </p>
        <ul className="mt-2 flex flex-wrap gap-1 text-sm">
          {assets.map((a) => (
            <li key={a.id}><Badge tone={a.deletedAt ? "err" : "dim"}>{a.name}{a.deletedAt ? " (trash)" : ""}</Badge></li>
          ))}
        </ul>
        <p className="mt-2 text-sm"><code>npm install {pkg.scope ? `@${pkg.scope}/` : ""}{pkg.name}</code></p>
      </section>

      <section aria-label="Build rilis images" className="panel">
        <h2 className="section-title">Build rilis images baru</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Tahap: license gate → alt gate → file gambar Canvas browser → manifest + wrapper →
          verifikasi → rilis immutable. Gate gagal = rilis tidak dibuat.
        </p>
        <label className="mt-3 flex items-start gap-2 text-sm font-medium">
          <input type="checkbox" checked={licenseOverride} onChange={(e) => setLicenseOverride(e.target.checked)} className="mt-0.5 h-5 w-5" />
          Override license gate (tercatat di rilis).
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnCls} disabled={Boolean(busy)} onClick={() => void doPreview()}>
            Pratinjau gate, diff &amp; semver
          </button>
        </div>
        {busy && <p role="status" className="mt-2 text-sm text-[var(--dim)]">{busy}</p>}
        {preview?.ok && (
          <div className="mt-4 space-y-3">
            <ul className="space-y-2 text-sm">
              {preview.gates.map((g) => (
                <li key={g.gate} className="flex flex-wrap items-center gap-2">
                  {gateBadge(g.status)} <span className="font-semibold">{g.gate}</span>
                  <span className="text-[var(--dim)]">{g.detail}</span>
                </li>
              ))}
            </ul>
            <div className="rounded-lg bg-[var(--surface2)] p-3 text-sm">
              <p className="font-semibold">
                Diff vs {preview.prevVersion ? `v${preview.prevVersion}` : "rilis pertama"} ({preview.assetCount} aset, {preview.expectedFiles.length} file gambar)
              </p>
              <ul className="mt-1 space-y-0.5 text-[var(--dim)]">
                <li>Ditambah: {preview.diff.added.join(", ") || "—"}</li>
                <li>Dihapus: {preview.diff.removed.join(", ") || "—"}</li>
                <li>Diganti nama: {preview.diff.renamed.map((r) => `${r.from} → ${r.to}`).join(", ") || "—"}</li>
                <li>Berubah: {preview.diff.changed.join(", ") || "—"}</li>
              </ul>
              <p className="mt-2">
                Saran semver: <Badge tone="dim">{preview.suggestedBump}</Badge> {preview.bumpReason}
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Versi rilis (semver)">
                <input {...FIELDS.buildImagesRelease.version} aria-label="Versi rilis images" className={inputCls} value={version}
                  onChange={(e) => setVersion(e.target.value)} placeholder="0.2.0" />
              </Field>
              <Field label="Catatan override">
                <input {...FIELDS.buildImagesRelease.overrideNote} aria-label="Catatan override images" className={inputCls} value={overrideNote}
                  onChange={(e) => setOverrideNote(e.target.value)} />
              </Field>
            </div>
            <button type="button" className={primaryCls} disabled={Boolean(busy) || !version.trim()}
              onClick={() => void doBuild()}>
              {busy || `Build & buat rilis images ${version}`}
            </button>
          </div>
        )}
        {buildResult && (
          <div className="mt-4 space-y-2 text-sm" role="status">
            <p className={buildResult.ok ? "font-semibold text-[var(--ok)]" : "font-semibold text-[var(--err)]"}>
              {buildResult.message}
            </p>
            <ol className="space-y-1">
              {buildResult.stages.map((s, idx) => (
                <li key={idx}>
                  <Badge tone={s.status === "gagal" ? "err" : "ok"}>{s.status}</Badge>{" "}
                  <span className="font-medium">{s.stage}</span> — <span className="text-[var(--dim)]">{s.detail}</span>
                </li>
              ))}
            </ol>
            {buildResult.gates.length > 0 && (
              <ul className="space-y-1">
                {buildResult.gates.map((g) => (
                  <li key={g.gate}>{gateBadge(g.status)} <span className="font-medium">{g.gate}</span> — <span className="text-[var(--dim)]">{g.detail}</span></li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <section aria-label="Daftar rilis images" className="panel">
        <h2 className="section-title">Rilis immutable ({releases.length})</h2>
        {releases.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">Belum ada rilis. Jalankan pratinjau lalu build di atas.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {releases.map((r) => (
              <li key={r.id} className="rounded-lg border border-[var(--border)] p-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-bold">v{r.version}</span>
                  <Badge tone="dim">{r.fileCount} file</Badge>
                  <Badge tone="dim">generator {r.generatorVersion}</Badge>
                  {r.licenseOverride && <Badge tone="warn">license override</Badge>}
                  <span className="text-[var(--dim)]">{new Date(r.createdAt).toLocaleString("id-ID")}</span>
                  <button type="button" className={`${btnCls} ml-auto`} aria-expanded={openReleaseId === r.id}
                    onClick={() => setOpenReleaseId(openReleaseId === r.id ? "" : r.id)}>
                    {openReleaseId === r.id ? "Tutup detail" : "Detail & unduh"}
                  </button>
                </div>
                <p className="mt-1 text-sm text-[var(--dim)]">
                  +{r.diff.added.length} ditambah · −{r.diff.removed.length} dihapus ·{" "}
                  {r.diff.renamed.length} rename · {r.diff.changed.length} berubah · saran {r.suggestedBump}
                </p>
                {openReleaseId === r.id && renderRelease(r.id)}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
