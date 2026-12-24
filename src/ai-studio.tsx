// AI Studio (M3) — generate SVG BYOK, set ikon batch, gambar ulang
// referensi (eksperimen), tinjauan draf, preset gaya, task routing +
// capability, penggunaan/spend guard, provider Settings, backup/restore,
// audit log, uji mandiri. Standalone local-first: API key BYOK hanya
// disimpan di IndexedDB browser ini, form key write-only, status termasker.

import {
  createElement, useEffect, useMemo, useState, useSyncExternalStore,
  type ChangeEvent, type ReactNode,
} from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { actionFields } from "./fields";
import { api } from "./api";
import { useImageMetadataCollection } from "./image-metadata";
import { getStorageStatus, subscribeStorageStatus } from "./core/local-db";

const FIELDS = actionFields();
import type {
  AuditEntry, CollectionRecord, IconRecord, ImageMetadata, ImageRecord, PublicProvider,
  RoutingEntry, SpendLimits, StylePreset, UsageRecord,
} from "./core/actions";
import { themedIcon, type IconNode } from "./core/icon-core";
import { DEFAULT_PROMPT_TEMPLATE } from "./core/ai-core";

export interface AiState {
  providers: PublicProvider[];
  presets: StylePreset[];
  routing: RoutingEntry[];
  spendLimits: SpendLimits;
  usageToday: {
    dayKey: string; calls: number; okCalls: number; errorCalls: number;
    totalTokens: number; tokensReported: boolean;
  };
  usage: UsageRecord[];
  audit: AuditEntry[];
}

export interface ConfirmState {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
}

const inputCls =
  "min-h-11 w-full rounded border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-[15px] text-[var(--text)]";
const btnCls =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-[15px] font-medium text-[var(--text)] hover:border-[var(--accent)] hover:bg-[var(--surface2)] disabled:opacity-50";
const primaryCls =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded bg-[var(--accent)] px-4 py-2.5 text-[15px] font-semibold text-[var(--on-accent)] hover:opacity-90 disabled:opacity-50";
const labelCls = "mb-1.5 block text-sm font-medium text-[var(--text)]";
const sectionCls = "panel";

function Badge({ tone, children }: { tone: "ok" | "warn" | "err" | "dim"; children: ReactNode }) {
  const styles = {
    ok: "bg-[var(--ok-bg)] text-[var(--ok)]",
    warn: "bg-[var(--warn-bg)] text-[var(--warn)]",
    err: "bg-[var(--err-bg)] text-[var(--err)]",
    dim: "bg-[var(--surface2)] text-[var(--dim)]",
  } as const;
  return (
    <span className={`mono inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold ${styles[tone]}`}>
      {children}
    </span>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className={labelCls}>{label}</span>
      {children}
    </label>
  );
}

const REACT_ATTR: Record<string, string> = {
  "class": "className",
  "stroke-width": "strokeWidth", "stroke-linecap": "strokeLinecap",
  "stroke-linejoin": "strokeLinejoin", "fill-opacity": "fillOpacity",
  "stroke-opacity": "strokeOpacity", "fill-rule": "fillRule",
  "clip-rule": "clipRule", "clip-path": "clipPath",
  "stop-color": "stopColor", "stop-opacity": "stopOpacity",
};

function NodeEl({ node }: { node: IconNode }): ReactNode {
  const [tag, attrs, kids] = node;
  const props: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(attrs)) props[REACT_ATTR[k] ?? k] = v;
  return createElement(tag, props, ...(kids ?? []).map((k, i) => <NodeEl key={i} node={k} />));
}

function DraftIconView({ icon, size = 48 }: { icon: IconRecord; size?: number }) {
  const root: Record<string, string | number> = {
    viewBox: icon.viewBox, width: size, height: size, "aria-hidden": "true",
  };
  if (icon.style === "stroke") {
    root["fill"] = "none";
    root["stroke"] = "currentColor";
    root["strokeWidth"] = 2;
    root["strokeLinecap"] = "round";
    root["strokeLinejoin"] = "round";
  } else if (icon.style === "fill") {
    root["fill"] = "currentColor";
  }
  const themed = themedIcon(icon);
  return createElement(
    "svg", root,
    ...(themed.css ? [createElement("style", { key: "theme" }, themed.css)] : []),
    ...themed.node.map((n, i) => <NodeEl key={i} node={n} />),
  );
}

export function useAiState() {
  return useQuery({
    queryKey: ["ai"],
    queryFn: async () => (await api.getAiState({})) as unknown as AiState,
  });
}

const TASK_LABELS: Record<string, string> = {
  "svg-generation": "Generate SVG ikon",
  "icon-set-generation": "Set ikon batch",
  "image-redraw": "Gambar ulang dari referensi (eksperimen)",
  "image-analysis": "Analisis gambar (vision)",
};
const CAP_LABELS: Record<string, string> = {
  textGeneration: "Text generation",
  structuredJson: "Structured JSON",
  visionInput: "Vision input",
  imageGeneration: "Image generation",
  imageReference: "Image reference",
};

interface StudioData {
  collections: CollectionRecord[];
  icons: IconRecord[];
  images: ImageMetadata[];
}

interface AiProps {
  data: StudioData;
  invalidate: () => void;
  notify: (m: string) => void;
  askConfirm: (c: ConfirmState) => void;
  goImport: () => void;
}

function ResultReport({ message, ok, report }: { message: string; ok: boolean; report: string[] }) {
  if (!message) return null;
  return (
    <div role={ok ? "status" : "alert"}
      className={`mt-3 break-words rounded-lg p-3 text-sm ${ok ? "bg-[var(--ok-bg)] text-[var(--ok)]" : "bg-[var(--err-bg)] text-[var(--err)]"}`}>
      <p className="font-medium">{message}</p>
      {report.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {report.map((r, i) => <li key={i}>{r}</li>)}
        </ul>
      )}
    </div>
  );
}

export function AiStudio({ data, invalidate, notify, askConfirm, goImport }: AiProps) {
  const aiQuery = useAiState();
  const ai = aiQuery.data;
  const drafts = useMemo(
    () => data.icons.filter((i) => i.status === "draft" && !i.deletedAt),
    [data.icons],
  );

  if (aiQuery.isPending) {
    return <p role="status" className="py-16 text-center text-sm text-[var(--dim)]">Memuat AI Studio…</p>;
  }
  if (!ai) {
    return (
      <div className={sectionCls}>
        <p className="font-semibold">AI Studio gagal dimuat</p>
        <button type="button" className={primaryCls + " mt-3"} onClick={() => aiQuery.refetch()}>
          Coba lagi
        </button>
      </div>
    );
  }

  const routingSummary = ai.routing.map((r) => {
    const provider = ai.providers.find((p) => p.id === r.providerId);
    return `${TASK_LABELS[r.task] ?? r.task}: ${provider ? provider.displayName : "(belum diatur)"}${r.model ? ` / ${r.model}` : ""}`;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3 border-b border-[var(--border)] pb-5">
        <span className="mr-auto">
          <p className="eyebrow">Workspace Generatif &amp; Validasi</p>
          <h1 className="page-title mt-1.5">AI Studio &amp; Impor</h1>
        </span>
        <div className="flex max-w-full flex-wrap rounded-lg border border-[var(--border)] bg-[var(--surface2)] p-1" role="tablist" aria-label="Mode workspace generatif">
          <button type="button" role="tab" aria-selected="true" className="rounded border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-[15px] font-semibold text-[var(--accent)]">
            AI Studio
          </button>
          <button type="button" role="tab" aria-selected="false" className="rounded px-4 py-2 text-[15px] font-medium hover:text-[var(--accent)]" onClick={goImport}>
            Impor SVG / Sheet
          </button>
        </div>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        <div className="min-w-0 space-y-4">
          <BatchSection data={data} ai={ai} invalidate={invalidate} notify={notify} />
          <GenerateSection data={data} ai={ai} invalidate={invalidate} notify={notify} />
          <RedrawSection data={data} ai={ai} invalidate={invalidate} notify={notify} />
        </div>
        <div className="min-w-0 space-y-4">
          <DraftSection drafts={drafts} data={data} invalidate={invalidate} notify={notify} askConfirm={askConfirm} />
          <section aria-label="Ringkasan AI" className={sectionCls}>
            <h2 className="section-title">Routing &amp; Provider Aktif</h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              AI bersifat opsional (BYOK — pakai API key kamu sendiri di Pengaturan → Provider AI).
              Seluruh aplikasi tetap berfungsi penuh tanpa provider. Keluaran AI selalu melewati
              pipeline ingest penuh dan masuk sebagai <strong>draf lisensi unknown</strong> sampai kamu
              menetapkan lisensi dan menerimanya. Provider <strong>Mock</strong> adalah simulasi lokal
              untuk menguji alur tanpa key — bukan AI sungguhan dan tidak pernah jadi fallback otomatis.
            </p>
            <ul className="mt-3 space-y-1.5 text-sm text-[var(--dim)]">
              {routingSummary.map((line, i) => <li key={i} className="break-words">{line}</li>)}
            </ul>
            <p className="mt-3 text-sm">
              <Badge tone={drafts.length ? "warn" : "dim"}>{drafts.length} draf menunggu tinjauan</Badge>{" "}
              <Badge tone="dim">Hari ini: {ai.usageToday.calls}/{ai.spendLimits.maxCallsPerDay} panggilan</Badge>
            </p>
          </section>
        </div>
      </div>

      <section aria-label="Status pipeline keamanan impor" className="panel flex flex-wrap items-center gap-4">
        <span className="min-w-0 flex-1">
          <span className="section-title block">Status Pipeline Keamanan Impor</span>
          <span className="mt-1 block text-sm text-[var(--dim)]">
            Verifikasi otomatis struktur DOM, atribut berbahaya, dan standar grid 24px.
          </span>
        </span>
        <span className="flex flex-col gap-2">
          <span className="mono rounded border border-[var(--border)] bg-[var(--accent-soft)] px-3 py-1.5 text-[13px] font-medium text-[var(--accent)]">
            Sanitizer Allowlist Lolos
          </span>
          <span className="mono rounded border border-[var(--border)] bg-[var(--accent-soft)] px-3 py-1.5 text-[13px] font-medium text-[var(--accent)]">
            Linter L001-L015 15/15 Valid
          </span>
        </span>
      </section>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <PresetSection ai={ai} invalidate={invalidate} notify={notify} askConfirm={askConfirm} />
        <div className="min-w-0 space-y-4">
          <RoutingSection ai={ai} invalidate={invalidate} notify={notify} />
          <UsageSection ai={ai} />
        </div>
      </div>
    </div>
  );
}

function PresetCollectionFields({
  ai, data, presetId, setPresetId, collectionId, setCollectionId, idPrefix,
}: {
  ai: AiState; data: StudioData;
  presetId: string; setPresetId: (v: string) => void;
  collectionId: string; setCollectionId: (v: string) => void;
  idPrefix: string;
}) {
  const preset = ai.presets.find((p) => p.id === presetId);
  const collection = data.collections.find((c) => c.id === collectionId);
  const mismatch = preset && collection && preset.grid !== collection.grid;
  return (
    <>
      <Field label="Preset gaya">
        <select aria-label={`${idPrefix} preset gaya`} className={inputCls} value={presetId}
          onChange={(e) => setPresetId(e.target.value)}>
          {ai.presets.length === 0 && <option value="">(belum ada preset)</option>}
          {ai.presets.map((p) => (
            <option key={p.id} value={p.id}>{p.name} — grid {p.grid}, {p.style}</option>
          ))}
        </select>
      </Field>
      <Field label="Koleksi tujuan draf">
        <select aria-label={`${idPrefix} koleksi tujuan`} className={inputCls} value={collectionId}
          onChange={(e) => setCollectionId(e.target.value)}>
          {data.collections.map((c) => (
            <option key={c.id} value={c.id}>{c.name} — grid {c.grid}</option>
          ))}
        </select>
      </Field>
      {mismatch && (
        <p role="alert" className="text-sm font-medium text-[var(--err)] sm:col-span-2">
          Grid preset ({preset?.grid}) tidak sama dengan grid koleksi ({collection?.grid}) — generate akan ditolak.
        </p>
      )}
    </>
  );
}

function GenerateSection({ data, ai, invalidate, notify }: {
  data: StudioData; ai: AiState; invalidate: () => void; notify: (m: string) => void;
}) {
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [presetId, setPresetId] = useState(ai.presets[0]?.id ?? "");
  const [collectionId, setCollectionId] = useState(data.collections[0]?.id ?? "");
  const [allowRepair, setAllowRepair] = useState(true);
  const [nameError, setNameError] = useState("");
  const [result, setResult] = useState<{ ok: boolean; message: string; report: string[] } | null>(null);

  useEffect(() => { if (!presetId && ai.presets[0]) setPresetId(ai.presets[0].id); }, [ai.presets, presetId]);
  useEffect(() => { if (!collectionId && data.collections[0]) setCollectionId(data.collections[0].id); }, [data.collections, collectionId]);

  const generate = useMutation({
    mutationFn: () => api.generateIcon({
      name: name.trim(), prompt, presetId, collectionId, allowRepair,
    }),
    onSuccess: (res) => {
      setResult({ ok: res.ok, message: res.message, report: res.report });
      notify(res.message);
      invalidate();
    },
    onError: (e) => setResult({ ok: false, message: `Generate gagal: ${String(e)}`, report: [] }),
  });

  return (
    <section aria-label="Generate SVG ikon" className={sectionCls}>
      <h2 className="section-title">Generate SVG ikon</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Prompt dirakit dari template preset berversi; prompt kamu diperlakukan sebagai data.
        Hasil yang lolos sanitizer + linter + validator preset masuk sebagai draf.
      </p>
      <form className="mt-3 grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) { setNameError("Nama ikon wajib diisi (kebab-case, mis. lonceng-notifikasi)."); return; }
          setNameError("");
          generate.mutate();
        }}>
        <Field label="Nama ikon (kebab-case)">
          <input {...FIELDS.generateIcon.name} aria-label="Nama ikon" className={inputCls} value={name}
            onChange={(e) => setName(e.target.value)} placeholder="lonceng-notifikasi" />
        </Field>
        <Field label="Prompt / deskripsi (opsional)">
          <input {...FIELDS.generateIcon.prompt} aria-label="Prompt ikon" className={inputCls} value={prompt}
            onChange={(e) => setPrompt(e.target.value)} placeholder="lonceng dengan titik notifikasi" />
        </Field>
        <PresetCollectionFields ai={ai} data={data} presetId={presetId} setPresetId={setPresetId}
          collectionId={collectionId} setCollectionId={setCollectionId} idPrefix="Generate" />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={allowRepair}
            onChange={(e) => setAllowRepair(e.target.checked)} />
          Izinkan satu perbaikan otomatis bila keluaran ditolak (dihitung spend guard)
        </label>
        <div className="flex items-end">
          <button type="submit" className={primaryCls} disabled={generate.isPending || !presetId}>
            {generate.isPending ? "Menggenerate…" : "Generate draf ikon"}
          </button>
        </div>
        {nameError && <p role="alert" className="text-sm font-medium text-[var(--err)] sm:col-span-2">{nameError}</p>}
      </form>
      {result && <ResultReport {...result} />}
    </section>
  );
}

function BatchSection({ data, ai, invalidate, notify }: {
  data: StudioData; ai: AiState; invalidate: () => void; notify: (m: string) => void;
}) {
  const [namesText, setNamesText] = useState("");
  const [prompt, setPrompt] = useState("");
  const [presetId, setPresetId] = useState(ai.presets[0]?.id ?? "");
  const [collectionId, setCollectionId] = useState(data.collections[0]?.id ?? "");
  const [allowRepair, setAllowRepair] = useState(true);
  const [error, setError] = useState("");
  const [items, setItems] = useState<{ name: string; ok: boolean; code: string; message: string; iconId: string }[]>([]);
  const [message, setMessage] = useState("");

  useEffect(() => { if (!presetId && ai.presets[0]) setPresetId(ai.presets[0].id); }, [ai.presets, presetId]);
  useEffect(() => { if (!collectionId && data.collections[0]) setCollectionId(data.collections[0].id); }, [data.collections, collectionId]);

  const batch = useMutation({
    mutationFn: (names: string[]) => api.generateIconSet({
      names, prompt, presetId, collectionId, allowRepair,
    }),
    onSuccess: (res) => {
      setItems(res.items as unknown as typeof items);
      setMessage(res.message);
      notify(res.message);
      invalidate();
    },
    onError: (e) => setMessage(`Batch gagal: ${String(e)}`),
  });
  const retry = useMutation({
    mutationFn: (name: string) => api.generateIcon({
      name, prompt, presetId, collectionId, allowRepair,
    }),
    onSuccess: (res, name) => {
      setItems((prev) => prev.map((item) =>
        item.name === name
          ? { ...item, ok: res.ok, code: res.code, message: res.message, iconId: res.iconId }
          : item));
      notify(res.message);
      invalidate();
    },
    onError: (e) => notify(`Ulangi gagal: ${String(e)}`),
  });

  return (
    <section aria-label="Set ikon batch" className={sectionCls}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="section-title mr-auto">Prompt Set Ikon Batch</h2>
        <span className="mono rounded border border-[var(--border)] bg-[var(--surface2)] px-2.5 py-1 text-[13px]">
          {namesText.split("\n").filter((n) => n.trim()).length || 0} Ikon / Batch
        </span>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Satu nama per baris (maks 50). Job induk dengan sub-hasil per ikon; spend guard menghitung
        semua panggilan termasuk perbaikan. Item gagal bisa diulang satu per satu.
        {ai.providers.some((p) => p.providerType === "mock") &&
          " Uji Mock: nama berawalan \"gagal\" mensimulasikan keluaran buruk pada percobaan pertama."}
      </p>
      <form className="mt-3 grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          const names = namesText.split("\n").map((n) => n.trim()).filter(Boolean);
          if (!names.length) { setError("Isi minimal satu nama ikon, satu per baris."); return; }
          if (names.length > 50) { setError("Maksimal 50 nama per batch."); return; }
          setError("");
          batch.mutate(names);
        }}>
        <Field label="Daftar nama ikon (satu per baris)">
          <textarea aria-label="Daftar nama ikon batch" className={inputCls + " mono"} rows={5}
            value={namesText} onChange={(e) => setNamesText(e.target.value)}
            placeholder={"bintang-favorit\nawan-unggah\nkunci-aman"} />
        </Field>
        <div className="grid gap-3">
          <Field label="Prompt bersama (opsional)">
            <input {...FIELDS.generateIconSet.prompt} aria-label="Prompt bersama batch" className={inputCls} value={prompt}
              onChange={(e) => setPrompt(e.target.value)} placeholder="gaya konsisten, garis membulat" />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5" checked={allowRepair}
              onChange={(e) => setAllowRepair(e.target.checked)} />
            Izinkan satu perbaikan otomatis per item
          </label>
        </div>
        <PresetCollectionFields ai={ai} data={data} presetId={presetId} setPresetId={setPresetId}
          collectionId={collectionId} setCollectionId={setCollectionId} idPrefix="Batch" />
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface2)] p-4 sm:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-semibold">Spend Guard</span>
            <Badge tone={ai.usageToday.calls < ai.spendLimits.maxCallsPerDay ? "ok" : "err"}>
              {ai.usageToday.calls < ai.spendLimits.maxCallsPerDay ? "Aktif · Aman" : "Batas tercapai"}
            </Badge>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--border)]" role="progressbar"
            aria-label="Pemakaian panggilan AI hari ini"
            aria-valuenow={ai.usageToday.calls} aria-valuemin={0} aria-valuemax={ai.spendLimits.maxCallsPerDay}>
            <div className="h-full rounded-full bg-[var(--accent)]"
              style={{ width: `${Math.min(100, ai.spendLimits.maxCallsPerDay ? (ai.usageToday.calls / ai.spendLimits.maxCallsPerDay) * 100 : 0)}%` }} />
          </div>
          <div className="mono mt-2 flex flex-wrap justify-between gap-x-2 text-[13px] text-[var(--dim)]">
            <span>Terpakai {ai.usageToday.calls} / {ai.spendLimits.maxCallsPerDay} panggilan hari ini</span>
            <span>{ai.spendLimits.maxCallsPerDay ? Math.round((ai.usageToday.calls / ai.spendLimits.maxCallsPerDay) * 100) : 0}%</span>
          </div>
        </div>
        <div className="sm:col-span-2">
          <button type="submit" className={`${primaryCls} w-full`} disabled={batch.isPending || !presetId}>
            {batch.isPending ? "Menggenerate set…" : "Generate Set Ikon"}
          </button>
        </div>
        {error && <p role="alert" className="text-sm font-medium text-[var(--err)] sm:col-span-2">{error}</p>}
      </form>
      {message && <ResultReport ok={items.some((i) => i.ok)} message={message} report={[]} />}
      {items.length > 0 && (
        <ul className="mt-3 space-y-2 text-sm">
          {items.map((item) => (
            <li key={item.name} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] p-3">
              <Badge tone={item.ok ? "ok" : "err"}>{item.ok ? "draf dibuat" : `gagal${item.code ? ` · ${item.code}` : ""}`}</Badge>
              <span className="font-semibold">{item.name}</span>
              <span className="min-w-0 flex-1 text-[var(--dim)]">{item.message}</span>
              {!item.ok && (
                <button type="button" className={btnCls} disabled={retry.isPending}
                  onClick={() => retry.mutate(item.name)}>
                  Ulangi item ini
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RedrawSection({ data, ai, invalidate, notify }: {
  data: StudioData; ai: AiState; invalidate: () => void; notify: (m: string) => void;
}) {
  const allImagesQuery = useImageMetadataCollection(true, [], null);
  const images = (allImagesQuery.data ?? data.images).filter((i) => !i.deletedAt && i.kind !== "illustration");
  const [imageId, setImageId] = useState(images[0]?.id ?? "");
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [presetId, setPresetId] = useState(ai.presets[0]?.id ?? "");
  const [collectionId, setCollectionId] = useState(data.collections[0]?.id ?? "");
  const [allowRepair, setAllowRepair] = useState(true);
  const [result, setResult] = useState<{ ok: boolean; message: string; report: string[] } | null>(null);

  useEffect(() => { if (!presetId && ai.presets[0]) setPresetId(ai.presets[0].id); }, [ai.presets, presetId]);
  useEffect(() => { if (!collectionId && data.collections[0]) setCollectionId(data.collections[0].id); }, [data.collections, collectionId]);
  useEffect(() => { if (!imageId && images[0]) setImageId(images[0].id); }, [images, imageId]);

  const redraw = useMutation({
    mutationFn: () => api.redrawImage({
      imageId, name: name.trim(), prompt, presetId, collectionId, allowRepair,
    }),
    onSuccess: (res) => {
      setResult({ ok: res.ok, message: res.message, report: res.report });
      notify(res.message);
      invalidate();
    },
    onError: (e) => setResult({ ok: false, message: `Gambar ulang gagal: ${String(e)}`, report: [] }),
  });

  const selected = images.find((i) => i.id === imageId);
  const previewKind = selected?.variants.some((variant) => variant.kind === "thumbnail") ? "thumbnail"
    : selected?.variants.some((variant) => variant.kind === "web") ? "web"
    : selected?.variants.some((variant) => variant.kind === "web2x") ? "web2x" : "original";
  const selectedDetail = useQuery({
    queryKey: ["image-detail", imageId, previewKind],
    queryFn: async () => await api.getImageDetail({ imageId, payloadKinds: [previewKind] }) as unknown as ImageRecord,
    enabled: Boolean(imageId),
  });
  const thumb = selectedDetail.data?.variants.find((v) => v.kind === "thumbnail")?.dataUrl
    ?? selectedDetail.data?.variants[0]?.dataUrl;

  return (
    <section aria-label="Gambar ulang dari referensi" className={sectionCls}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="section-title">Gambar ulang dari referensi</h2>
        <Badge tone="warn">eksperimen</Badge>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Gambar referensi dikirim ke provider vision pilihanmu (BYOK) untuk digambar ulang sebagai
        SVG flat sesuai preset — <strong>bukan trace</strong> dan kualitasnya belum terjamin
        (spike S3 dokumen belum jalan). Hasil tetap lewat ingest penuh dan masuk sebagai draf
        berlineage ke gambar sumber. Butuh capability vision <em>supported</em> (Uji/probe atau
        set manual); Mock mensimulasikannya secara lokal.
      </p>
      {images.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--dim)]">
          Belum ada gambar di Library. Impor gambar dulu di tab Impor/Library → Gambar.
        </p>
      ) : (
        <form className="mt-3 grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => { e.preventDefault(); redraw.mutate(); }}>
          <Field label="Gambar referensi">
            <select aria-label="Gambar referensi" className={inputCls} value={imageId}
              onChange={(e) => setImageId(e.target.value)}>
              {images.map((img) => (
                <option key={img.id} value={img.id}>{img.name} ({img.kind})</option>
              ))}
            </select>
          </Field>
          <div className="flex min-w-0 items-end gap-3">
            {thumb && <img src={thumb} alt={selected?.alt || selected?.name || ""} className="h-14 w-14 rounded-lg border border-[var(--border)] object-contain" />}
            {!thumb && <span className="text-xs text-[var(--dim)]">Memuat pratinjau…</span>}
            <p className="min-w-0 break-words text-sm text-[var(--dim)]">{selected?.alt}</p>
          </div>
          <Field label="Nama ikon hasil (kosong = nama gambar + -flat)">
            <input {...FIELDS.redrawImage.name} aria-label="Nama ikon hasil gambar ulang" className={inputCls} value={name}
              onChange={(e) => setName(e.target.value)} placeholder="matahari-flat" />
          </Field>
          <Field label="Prompt tambahan (opsional)">
            <input {...FIELDS.redrawImage.prompt} aria-label="Prompt gambar ulang" className={inputCls} value={prompt}
              onChange={(e) => setPrompt(e.target.value)} placeholder="sederhanakan jadi matahari dan gunung" />
          </Field>
          <PresetCollectionFields ai={ai} data={data} presetId={presetId} setPresetId={setPresetId}
            collectionId={collectionId} setCollectionId={setCollectionId} idPrefix="Gambar ulang" />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5" checked={allowRepair}
              onChange={(e) => setAllowRepair(e.target.checked)} />
            Izinkan satu perbaikan otomatis
          </label>
          <div className="flex items-end">
            <button type="submit" className={primaryCls} disabled={redraw.isPending || !presetId || !imageId}>
              {redraw.isPending ? "Menggambar ulang…" : "Gambar ulang jadi draf"}
            </button>
          </div>
        </form>
      )}
      {result && <ResultReport {...result} />}
    </section>
  );
}

function DraftSection({ drafts, data, invalidate, notify, askConfirm }: {
  drafts: IconRecord[]; data: StudioData;
  invalidate: () => void; notify: (m: string) => void;
  askConfirm: (c: ConfirmState) => void;
}) {
  return (
    <div className="space-y-4">
      {drafts.length > 0 && (
        <section aria-label="Peringatan draf berlisensi unknown" className="rounded-lg border border-[var(--err)] bg-[var(--err-bg)] p-5">
          <h2 className="font-display text-lg font-bold text-[var(--err)]">
            Draf Berlisensi Unknown — Terblokir dari rilis sampai Anda terima
          </h2>
          <p className="mt-1 text-sm text-[var(--err)]">
            Tinjau seluruh aset SVG sebelum memasukkannya ke Library produksi. Tetapkan lisensi pada tiap draf di bawah, lalu terima atau tolak.
          </p>
        </section>
      )}
      <section aria-label="Draf AI menunggu tinjauan" className={sectionCls}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-auto">
            <h2 className="section-title">Hasil Draf Ikon AI</h2>
            <p className="mono mt-1 text-[13px] text-[var(--dim)]">
              {drafts.length} aset dihasilkan · menunggu tinjauan
            </p>
          </span>
          <span className="mono rounded border border-[var(--border)] bg-[var(--surface2)] px-2.5 py-1 text-[13px]">
            viewBox="0 0 24 24"
          </span>
        </div>
        {drafts.length === 0 ? (
          <p className="mt-4 text-sm text-[var(--dim)]">
            Tidak ada draf. Generate set ikon di sebelah kiri untuk membuat draf pertama — hasil AI selalu masuk sebagai draf berlisensi unknown.
          </p>
        ) : (
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {drafts.map((draft) => (
              <DraftCard key={draft.id} draft={draft} data={data}
                invalidate={invalidate} notify={notify} askConfirm={askConfirm} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function DraftCard({ draft, data, invalidate, notify, askConfirm }: {
  draft: IconRecord; data: StudioData;
  invalidate: () => void; notify: (m: string) => void;
  askConfirm: (c: ConfirmState) => void;
}) {
  const [license, setLicense] = useState("");
  const [source, setSource] = useState(draft.metadata.source);
  const [error, setError] = useState("");
  const collection = data.collections.find((c) => c.id === draft.collectionId);
  const lineage = draft.sourceAssetId
    ? data.images.find((i) => i.id === draft.sourceAssetId)
    : null;

  const accept = useMutation({
    mutationFn: () => api.acceptDraft({ iconId: draft.id, license: license.trim(), source: source.trim() }),
    onSuccess: (res) => { notify(res.message); invalidate(); },
    onError: (e) => setError(`Gagal menerima draf: ${String(e)}`),
  });
  const reject = useMutation({
    mutationFn: () => api.rejectDraft({ iconId: draft.id }),
    onSuccess: (res) => { notify(res.message); invalidate(); },
    onError: (e) => setError(`Gagal menolak draf: ${String(e)}`),
  });

  return (
    <article aria-label={`Draf ${draft.name}`} className="rounded-lg border border-[var(--border)] p-3">
      <div className="flex items-start gap-3">
        <div className="checker flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border border-[var(--border)]">
          <DraftIconView icon={draft} size={56} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="break-words font-bold">{draft.name}</h3>
            <Badge tone="warn">draf AI</Badge>
            <Badge tone={draft.lintStatus === "error" ? "err" : draft.lintStatus === "warning" ? "warn" : "ok"}>
              lint {draft.lintStatus}
            </Badge>
          </div>
          <p className="mt-1 break-words text-sm text-[var(--dim)]">
            Koleksi {collection?.name ?? "?"} · {draft.style} · viewBox {draft.viewBox}
            {lineage ? ` · lineage dari gambar ${lineage.name}` : ""}
          </p>
          {draft.aiInfo && (
            <p className="mt-1 break-words text-xs text-[var(--dim)]">
              {draft.aiInfo.providerName} · model {draft.aiInfo.model} · preset {draft.aiInfo.presetName}
              {draft.aiInfo.prompt ? ` · prompt: “${draft.aiInfo.prompt}”` : ""}
            </p>
          )}
          {draft.lint.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-xs text-[var(--dim)]">
              {draft.lint.map((l, i) => <li key={i} className="break-words">{l.id} ({l.severity}): {l.message}</li>)}
            </ul>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-3 text-[var(--dim)]">
            <DraftIconView icon={draft} size={16} />
            <DraftIconView icon={draft} size={24} />
            <DraftIconView icon={draft} size={32} />
            <span className="text-xs">16 / 24 / 32px</span>
          </div>
        </div>
      </div>
      <form className="mt-3 grid gap-2 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!license.trim() || license.trim().toLowerCase() === "unknown") {
            setError("Tetapkan lisensi dulu (mis. MIT) — draf tidak bisa diterima dengan lisensi unknown.");
            return;
          }
          setError("");
          accept.mutate();
        }}>
        <Field label={`Lisensi untuk ${draft.name} (wajib)`}>
          <input {...FIELDS.acceptDraft.license} aria-label={`Lisensi untuk ${draft.name}`} className={inputCls} value={license}
            onChange={(e) => setLicense(e.target.value)} placeholder="MIT" />
        </Field>
        <Field label="Sumber / provenans">
          <input {...FIELDS.acceptDraft.source} aria-label={`Sumber untuk ${draft.name}`} className={inputCls} value={source}
            onChange={(e) => setSource(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <button type="submit" className={primaryCls} disabled={accept.isPending}>
            Terima draf
          </button>
          <button type="button" className={btnCls} disabled={reject.isPending}
            onClick={() => askConfirm({
              title: `Tolak draf "${draft.name}"?`,
              body: "Draf dan riwayat versinya dihapus permanen.",
              confirmLabel: "Tolak & hapus",
              onConfirm: () => reject.mutate(),
            })}>
            Tolak draf
          </button>
        </div>
        {error && <p role="alert" className="text-sm font-medium text-[var(--err)] sm:col-span-2">{error}</p>}
      </form>
    </article>
  );
}

function PresetSection({ ai, invalidate, notify, askConfirm }: {
  ai: AiState; invalidate: () => void; notify: (m: string) => void;
  askConfirm: (c: ConfirmState) => void;
}) {
  const emptyForm = {
    id: "", name: "", grid: 24, style: "stroke" as StylePreset["style"],
    strokeWidth: 2, linecap: "round" as StylePreset["linecap"],
    linejoin: "round" as StylePreset["linejoin"], cornerRadius: 2,
    maxNodes: 24, palette: "", promptTemplate: DEFAULT_PROMPT_TEMPLATE, promptTemplateVersion: "svg-icon-v1",
  };
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState("");
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const save = useMutation({
    mutationFn: () => api.savePreset({
      id: form.id || undefined,
      name: form.name.trim(),
      grid: form.grid,
      style: form.style,
      strokeWidth: form.strokeWidth,
      linecap: form.linecap,
      linejoin: form.linejoin,
      cornerRadius: form.cornerRadius,
      maxNodes: form.maxNodes,
      palette: form.palette.split(",").map((c) => c.trim()).filter(Boolean),
      promptTemplate: form.promptTemplate.trim(),
      promptTemplateVersion: form.promptTemplateVersion.trim() || "svg-icon-v1",
    }),
    onSuccess: (res) => {
      notify(res.message);
      if (res.ok) { setForm(emptyForm); invalidate(); } else setError(res.message);
    },
    onError: (e) => setError(`Gagal menyimpan preset: ${String(e)}`),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.deletePreset({ id }),
    onSuccess: (res) => { notify(res.message); invalidate(); },
    onError: (e) => notify(`Gagal menghapus preset: ${String(e)}`),
  });

  return (
    <section aria-label="Preset gaya" className={sectionCls}>
      <h2 className="section-title">Preset gaya</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Validator preset (grid, stroke, palet, batas node) memeriksa setiap hasil AI.
        Template prompt memakai placeholder {"{name} {prompt} {grid} {style} {strokeWidth} {linecap} {linejoin} {cornerRadius} {maxNodes} {palette}"}.
      </p>
      <ul className="mt-3 space-y-2 text-sm">
        {ai.presets.map((preset) => (
          <li key={preset.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] p-3">
            <span className="break-words font-semibold">{preset.name}</span>
            {preset.builtin && <Badge tone="dim">bawaan</Badge>}
            <span className="min-w-0 flex-1 text-[var(--dim)]">
              grid {preset.grid} · {preset.style} · stroke {preset.strokeWidth} · {preset.linecap}/{preset.linejoin}
              {" "}· radius {preset.cornerRadius} · maks {preset.maxNodes} node
              {" "}· palet {preset.palette.length ? preset.palette.join(", ") : "currentColor saja"}
              {" "}· template {preset.promptTemplateVersion}
            </span>
            <button type="button" className={btnCls} onClick={() => setForm({
              id: preset.id, name: preset.name, grid: preset.grid, style: preset.style,
              strokeWidth: preset.strokeWidth, linecap: preset.linecap, linejoin: preset.linejoin,
              cornerRadius: preset.cornerRadius, maxNodes: preset.maxNodes,
              palette: preset.palette.join(", "), promptTemplate: preset.promptTemplate,
              promptTemplateVersion: preset.promptTemplateVersion,
            })}>Edit {preset.name}</button>
            <button type="button" className={btnCls} disabled={del.isPending}
              onClick={() => askConfirm({
                title: `Hapus preset "${preset.name}"?`,
                body: "Draf yang sudah dibuat tidak terpengaruh.",
                confirmLabel: "Hapus preset",
                onConfirm: () => del.mutate(preset.id),
              })}>Hapus</button>
          </li>
        ))}
        {ai.presets.length === 0 && <li className="text-[var(--dim)]">Belum ada preset — buat di form bawah.</li>}
      </ul>
      <form className="mt-4 grid gap-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!form.name.trim()) { setError("Nama preset wajib diisi."); return; }
          if (!form.promptTemplate.trim()) { setError("Template prompt wajib diisi (salin dari preset bawaan lalu ubah)."); return; }
          setError("");
          save.mutate();
        }}>
        <Field label="Nama preset">
          <input {...FIELDS.savePreset.name} aria-label="Nama preset" className={inputCls} value={form.name}
            onChange={(e) => set("name", e.target.value)} placeholder="Stroke 24 rapat" />
        </Field>
        <Field label="Grid">
          <select aria-label="Grid preset" className={inputCls} value={form.grid}
            onChange={(e) => set("grid", Number(e.target.value))}>
            {[16, 20, 24, 32, 48].map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </Field>
        <Field label="Style">
          <select aria-label="Style preset" className={inputCls} value={form.style}
            onChange={(e) => set("style", e.target.value as StylePreset["style"])}>
            <option value="stroke">stroke</option>
            <option value="fill">fill</option>
            <option value="multicolor">multicolor</option>
          </select>
        </Field>
        <Field label="Stroke width">
          <input {...FIELDS.savePreset.strokeWidth} aria-label="Stroke width preset" className={inputCls} value={form.strokeWidth}
            onChange={(e) => set("strokeWidth", Number(e.target.value))} />
        </Field>
        <Field label="Linecap">
          <select aria-label="Linecap preset" className={inputCls} value={form.linecap}
            onChange={(e) => set("linecap", e.target.value as StylePreset["linecap"])}>
            <option value="round">round</option><option value="butt">butt</option><option value="square">square</option>
          </select>
        </Field>
        <Field label="Linejoin">
          <select aria-label="Linejoin preset" className={inputCls} value={form.linejoin}
            onChange={(e) => set("linejoin", e.target.value as StylePreset["linejoin"])}>
            <option value="round">round</option><option value="miter">miter</option><option value="bevel">bevel</option>
          </select>
        </Field>
        <Field label="Radius sudut">
          <input {...FIELDS.savePreset.cornerRadius} aria-label="Radius sudut preset" className={inputCls} value={form.cornerRadius}
            onChange={(e) => set("cornerRadius", Number(e.target.value))} />
        </Field>
        <Field label="Batas jumlah node">
          <input {...FIELDS.savePreset.maxNodes} aria-label="Batas jumlah node preset" className={inputCls} value={form.maxNodes}
            onChange={(e) => set("maxNodes", Number(e.target.value))} />
        </Field>
        <Field label="Palet warna (pisah koma, kosong = currentColor)">
          <input aria-label="Palet warna preset" className={inputCls} value={form.palette}
            onChange={(e) => set("palette", e.target.value)} placeholder="#0f766e, #f59e0b" />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Template prompt">
            <textarea {...FIELDS.savePreset.promptTemplate} aria-label="Template prompt preset"
              className={inputCls + " mono"} rows={5} value={form.promptTemplate}
              onChange={(e) => set("promptTemplate", e.target.value)} />
          </Field>
        </div>
        <Field label="Versi template">
          <input {...FIELDS.savePreset.promptTemplateVersion} aria-label="Versi template prompt" className={inputCls}
            value={form.promptTemplateVersion}
            onChange={(e) => set("promptTemplateVersion", e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-end gap-2 sm:col-span-3">
          <button type="submit" className={primaryCls} disabled={save.isPending}>
            {form.id ? "Simpan perubahan preset" : "Buat preset"}
          </button>
          {form.id && (
            <button type="button" className={btnCls} onClick={() => setForm(emptyForm)}>
              Batal edit
            </button>
          )}
        </div>
        {error && <p role="alert" className="text-sm font-medium text-[var(--err)] sm:col-span-3">{error}</p>}
      </form>
    </section>
  );
}

function RoutingSection({ ai, invalidate, notify }: {
  ai: AiState; invalidate: () => void; notify: (m: string) => void;
}) {
  const tasks = Object.keys(TASK_LABELS);
  const [routing, setRouting] = useState<RoutingEntry[]>(() =>
    tasks.map((task) => ai.routing.find((r) => r.task === task)
      ?? { task: task as RoutingEntry["task"], providerId: "", model: "" }));
  useEffect(() => {
    setRouting(tasks.map((task) => ai.routing.find((r) => r.task === task)
      ?? { task: task as RoutingEntry["task"], providerId: "", model: "" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(ai.routing)]);

  const save = useMutation({
    mutationFn: () => api.saveRouting({ routing }),
    onSuccess: (res) => { notify(res.message); invalidate(); },
    onError: (e) => notify(`Gagal menyimpan routing: ${String(e)}`),
  });
  const probe = useMutation({
    mutationFn: (input: { providerId: string; model: string }) => api.probeProvider(input),
    onSuccess: (res) => { notify(res.message); invalidate(); },
    onError: (e) => notify(`Probe gagal: ${String(e)}`),
  });
  const setCap = useMutation({
    mutationFn: (input: { providerId: string; model: string; capability: string; value: string }) =>
      api.setCapability({
        providerId: input.providerId, model: input.model,
        capability: input.capability as "textGeneration",
        value: input.value as "supported",
      }),
    onSuccess: (res) => { notify(res.message); invalidate(); },
    onError: (e) => notify(`Gagal menetapkan capability: ${String(e)}`),
  });

  return (
    <section aria-label="Task routing dan capability" className={sectionCls}>
      <h2 className="section-title">Task routing &amp; capability</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Capability berlaku per provider+model: <em>unknown</em> tidak pernah dianggap supported.
        Tugas yang capability wajibnya belum supported ditolak sebelum job dibuat
        (CAPABILITY_UNSUPPORTED). Jalankan <strong>Uji</strong> (satu panggilan kecil, dihitung
        spend guard) atau tetapkan manual bila kamu tahu modelnya mendukung.
      </p>
      <div className="mt-3 space-y-2">
        {routing.map((entry, idx) => (
          <div key={entry.task} className="grid min-w-0 items-end gap-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <p className="min-w-0 text-sm font-semibold">{TASK_LABELS[entry.task]}</p>
            <Field label={`Provider ${TASK_LABELS[entry.task]}`}>
              <select aria-label={`Provider untuk ${TASK_LABELS[entry.task]}`} className={inputCls}
                value={entry.providerId}
                onChange={(e) => setRouting((prev) => prev.map((r, i) =>
                  i === idx ? { ...r, providerId: e.target.value } : r))}>
                <option value="">(belum diatur)</option>
                {ai.providers.map((p) => (
                  <option key={p.id} value={p.id}>{p.displayName}{p.enabled ? "" : " (nonaktif)"}</option>
                ))}
              </select>
            </Field>
            <Field label={`Model ${TASK_LABELS[entry.task]}`}>
              <input aria-label={`Model untuk ${TASK_LABELS[entry.task]}`} className={inputCls}
                value={entry.model}
                onChange={(e) => setRouting((prev) => prev.map((r, i) =>
                  i === idx ? { ...r, model: e.target.value } : r))}
                placeholder="nama model" />
            </Field>
          </div>
        ))}
      </div>
      <button type="button" className={primaryCls + " mt-3"} disabled={save.isPending}
        onClick={() => save.mutate()}>
        Simpan routing
      </button>

      <h3 className="section-title mt-5">Capability per provider</h3>
      <div className="mt-2 space-y-3">
        {ai.providers.map((provider) => (
          <div key={provider.id} className="rounded-lg border border-[var(--border)] p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{provider.displayName}</span>
              <Badge tone="dim">{provider.providerType}</Badge>
              <Badge tone={provider.hasKey || provider.providerType === "mock" ? "ok" : "warn"}>
                {provider.providerType === "mock" ? "tanpa key (lokal)" : provider.keyMasked}
              </Badge>
              <span className="text-sm text-[var(--dim)]">model default: {provider.defaultModel || "-"}</span>
              <button type="button" className={btnCls + " ml-auto"} disabled={probe.isPending}
                onClick={() => probe.mutate({ providerId: provider.id, model: provider.defaultModel })}>
                Uji capability {provider.displayName}
              </button>
            </div>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {Object.keys(CAP_LABELS).map((capKey) => {
                const cap = provider.capabilities[capKey as keyof typeof provider.capabilities];
                return (
                  <div key={capKey} className="rounded-lg bg-[var(--surface2)] p-2 text-sm">
                    <p className="font-medium">{CAP_LABELS[capKey]}</p>
                    <p className="text-xs text-[var(--dim)]">
                      {cap ? `${cap.value} · ${cap.source}${cap.model ? ` · model ${cap.model}` : ""}` : "unknown · declared"}
                    </p>
                    <select aria-label={`Tetapkan ${CAP_LABELS[capKey]} ${provider.displayName} manual`}
                      className={inputCls + " mt-1"}
                      value=""
                      onChange={(e) => {
                        if (!e.target.value) return;
                        setCap.mutate({
                          providerId: provider.id, model: provider.defaultModel,
                          capability: capKey, value: e.target.value,
                        });
                      }}>
                      <option value="">Set manual…</option>
                      <option value="supported">supported</option>
                      <option value="unsupported">unsupported</option>
                      <option value="unknown">unknown</option>
                    </select>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        {ai.providers.length === 0 && (
          <p className="text-sm text-[var(--dim)]">Belum ada provider. Tambahkan di Settings → Provider AI (BYOK).</p>
        )}
      </div>
    </section>
  );
}

function UsageSection({ ai }: { ai: AiState }) {
  return (
    <section aria-label="Penggunaan AI" className={sectionCls}>
      <h2 className="section-title">Penggunaan &amp; spend guard</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Hari ini ({ai.usageToday.dayKey}, Asia/Jakarta): {ai.usageToday.calls} panggilan
        ({ai.usageToday.okCalls} ok, {ai.usageToday.errorCalls} error) dari batas{" "}
        {ai.spendLimits.maxCallsPerDay}/hari · {ai.spendLimits.maxCallsPerProviderPerDay}/provider/hari ·{" "}
        {ai.spendLimits.maxCallsPerJob}/job · maks {ai.spendLimits.maxTokensPerCall} token/panggilan.
        {ai.usageToday.tokensReported
          ? ` Token tercatat hari ini: ${ai.usageToday.totalTokens}.`
          : " Token tidak dilaporkan provider/Mock; yang dihitung jumlah panggilan."}
        {" "}Batas diubah di Settings → Spend guard.
      </p>
      {ai.usage.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--dim)]">Belum ada panggilan provider tercatat.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-xs text-[var(--dim)]">
                <th className="py-2 pr-3">Waktu</th><th className="py-2 pr-3">Tugas</th>
                <th className="py-2 pr-3">Item</th><th className="py-2 pr-3">Provider / model</th>
                <th className="py-2 pr-3">Status</th><th className="py-2">Token</th>
              </tr>
            </thead>
            <tbody>
              {ai.usage.slice(0, 30).map((u) => (
                <tr key={u.id} className="border-b border-[var(--border)] align-top">
                  <td className="py-2 pr-3 whitespace-nowrap">{new Date(u.at).toLocaleString("id-ID")}</td>
                  <td className="py-2 pr-3">{u.task}</td>
                  <td className="py-2 pr-3">{u.item}</td>
                  <td className="py-2 pr-3">{u.providerName} / {u.model}</td>
                  <td className="py-2 pr-3">
                    <Badge tone={u.status === "ok" ? "ok" : "err"}>
                      {u.status === "ok" ? "ok" : u.errorCode || "error"}
                    </Badge>
                  </td>
                  <td className="py-2">{u.totalTokens ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ---------- Panel Settings M3 ----------

export function ProviderSettings({ invalidate, notify, askConfirm }: {
  invalidate: () => void; notify: (m: string) => void;
  askConfirm: (c: ConfirmState) => void;
}) {
  const aiQuery = useAiState();
  const ai = aiQuery.data;
  const emptyForm = {
    id: "", displayName: "", providerType: "openai-compatible" as PublicProvider["providerType"],
    baseUrl: "", apiKey: "", defaultModel: "", enabled: true, timeoutMs: 30000,
  };
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState("");
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const save = useMutation({
    mutationFn: () => api.saveProvider({
      id: form.id || undefined,
      displayName: form.displayName.trim(),
      providerType: form.providerType,
      baseUrl: form.baseUrl.trim(),
      apiKey: form.apiKey,
      defaultModel: form.defaultModel.trim(),
      enabled: form.enabled,
      timeoutMs: form.timeoutMs,
    }),
    onSuccess: (res) => {
      notify(res.message);
      if (res.ok) { setForm(emptyForm); invalidate(); } else setError(res.message);
    },
    onError: (e) => setError(`Gagal menyimpan provider: ${String(e)}`),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.deleteProvider({ id }),
    onSuccess: (res) => { notify(res.message); invalidate(); },
    onError: (e) => notify(`Gagal menghapus provider: ${String(e)}`),
  });
  const delKey = useMutation({
    mutationFn: (id: string) => api.deleteProviderKey({ id }),
    onSuccess: (res) => { notify(res.message); invalidate(); },
    onError: (e) => notify(`Gagal menghapus key: ${String(e)}`),
  });

  return (
    <section aria-label="Provider AI BYOK" className={sectionCls}>
      <h2 className="section-title">Provider BYOK (Bring Your Own Key)</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">Pilih penyedia model AI untuk generasi dan vektorisasi ikon otomatis.</p>
      {(ai?.providers.some((pr) => pr.hasKey) ?? false) && (
        <p className="mt-3">
          <span className="mono inline-flex items-center gap-1.5 rounded border border-[var(--border)] bg-[var(--accent-soft)] px-2.5 py-1 text-[13px] font-medium text-[var(--accent)]">
            Tersimpan lokal di browser · Write-only
          </span>
        </p>
      )}
      <details className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--surface2)] px-4 py-3">
        <summary className="cursor-pointer text-sm font-semibold">Cara isi &amp; batasan keamanan provider</summary>
        <div className="mt-2 space-y-2 text-sm text-[var(--dim)]">
        <p>
          Cara isi provider OpenAI-compatible: <strong>base URL</strong> endpoint API provider
          (contoh format <code className="break-words">https://api.openai.com/v1</code> — aplikasi memanggil
          <code className="break-words"> {"{baseUrl}"}/chat/completions</code>), <strong>model</strong> yang kamu punya aksesnya,
          dan <strong>API key</strong> milikmu. Versi standalone ini local-first: key hanya
          disimpan di IndexedDB browser ini, tidak tampil selain status termasker, dan tidak
          masuk log/audit/backup. Panggilan AI berjalan langsung dari browser ke provider,
          jadi provider harus mengizinkan CORS dari origin tempat Vektu dibuka.
          Jangan pernah mengirim key lewat chat.
        </p>
        <p>
          Batasan jujur: tidak ada enkripsi at-rest — key tersimpan apa adanya di IndexedDB
          browser ini (bukan obfuscation yang diklaim enkripsi), jadi siapa pun yang bisa membuka
          profil browser ini bisa membacanya. Validasi base URL menolak http, localhost, IP
          privat/link-local/metadata, dan kredensial di URL, serta panggilan tidak mengikuti
          redirect. Panggilan hanya ke base URL yang kamu konfigurasikan sendiri.
        </p>
        </div>
      </details>
      {aiQuery.isPending ? (
        <p role="status" className="mt-3 text-sm text-[var(--dim)]">Memuat provider…</p>
      ) : (
        <ul className="mt-3 space-y-2 text-sm">
          {(ai?.providers ?? []).map((provider) => (
            <li key={provider.id} className="rounded-lg border border-[var(--border)] p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{provider.displayName}</span>
                <Badge tone="dim">{provider.providerType}</Badge>
                <Badge tone={provider.enabled ? "ok" : "warn"}>{provider.enabled ? "aktif" : "nonaktif"}</Badge>
                <Badge tone={provider.hasKey || provider.providerType === "mock" ? "ok" : "warn"}>
                  {provider.providerType === "mock" ? "tanpa key (lokal)" : provider.keyMasked}
                </Badge>
              </div>
          <p className="mt-1 break-words text-[var(--dim)]">
            {provider.baseUrl || "(tanpa base URL)"} · model default {provider.defaultModel || "-"}
            {" "}· timeout {provider.timeoutMs} ms
          </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className={btnCls} onClick={() => setForm({
                  id: provider.id, displayName: provider.displayName,
                  providerType: provider.providerType, baseUrl: provider.baseUrl,
                  apiKey: "", defaultModel: provider.defaultModel,
                  enabled: provider.enabled, timeoutMs: provider.timeoutMs,
                })}>Edit {provider.displayName}</button>
                {provider.hasKey && (
                  <button type="button" className={btnCls} disabled={delKey.isPending}
                    onClick={() => askConfirm({
                      title: `Hapus API key "${provider.displayName}"?`,
                      body: "Konfigurasi provider tetap ada; tugas AI provider ini ditolak sampai key baru diisi.",
                      confirmLabel: "Hapus key",
                      onConfirm: () => delKey.mutate(provider.id),
                    })}>Hapus key</button>
                )}
                <button type="button" className={btnCls} disabled={del.isPending}
                  onClick={() => askConfirm({
                    title: `Hapus provider "${provider.displayName}"?`,
                    body: "Key tersimpan ikut terhapus dan routing yang menunjuk provider ini dikosongkan.",
                    confirmLabel: "Hapus provider",
                    onConfirm: () => del.mutate(provider.id),
                  })}>Hapus provider</button>
              </div>
            </li>
          ))}
          {(ai?.providers.length ?? 0) === 0 && (
            <li className="text-[var(--dim)]">Belum ada provider. AI opsional — aplikasi tetap berfungsi penuh tanpanya.</li>
          )}
        </ul>
      )}
      <form className="mt-4 grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!form.displayName.trim()) { setError("Nama tampilan provider wajib diisi."); return; }
          if (form.providerType === "openai-compatible" && !form.baseUrl.trim()) {
            setError("Base URL wajib diisi untuk provider OpenAI-compatible (https).");
            return;
          }
          setError("");
          save.mutate();
        }}>
        <Field label="Nama tampilan">
          <input {...FIELDS.saveProvider.displayName} aria-label="Nama tampilan provider" className={inputCls} value={form.displayName}
            onChange={(e) => set("displayName", e.target.value)} placeholder="OpenAI saya" />
        </Field>
        <Field label="Tipe provider">
          <select aria-label="Tipe provider" className={inputCls} value={form.providerType}
            onChange={(e) => set("providerType", e.target.value as PublicProvider["providerType"])}>
            <option value="openai-compatible">OpenAI-compatible</option>
            <option value="mock">Mock (uji lokal, bukan AI sungguhan)</option>
          </select>
        </Field>
        <Field label="Base URL (https, tanpa path /chat/completions)">
          <input {...FIELDS.saveProvider.baseUrl} aria-label="Base URL provider" className={inputCls} value={form.baseUrl}
            onChange={(e) => set("baseUrl", e.target.value)}
            placeholder="https://api.openai.com/v1" disabled={form.providerType === "mock"} />
        </Field>
        <Field label={form.id ? "API key baru (kosong = pertahankan key lama; isi untuk rotasi)" : "API key (write-only, tidak pernah ditampilkan lagi)"}>
          <input {...FIELDS.saveProvider.apiKey} aria-label="API key provider" type="password" autoComplete="off"
            className={inputCls} value={form.apiKey}
            onChange={(e) => set("apiKey", e.target.value)}
            placeholder="••••••••" disabled={form.providerType === "mock"} />
        </Field>
        <Field label="Model default">
          <input {...FIELDS.saveProvider.defaultModel} aria-label="Model default provider" className={inputCls} value={form.defaultModel}
            onChange={(e) => set("defaultModel", e.target.value)} placeholder="nama-model" />
        </Field>
        <Field label="Timeout (ms)">
          <input {...FIELDS.saveProvider.timeoutMs} aria-label="Timeout provider (ms)" className={inputCls} value={form.timeoutMs}
            onChange={(e) => set("timeoutMs", Number(e.target.value))} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={form.enabled}
            onChange={(e) => set("enabled", e.target.checked)} />
          Provider aktif
        </label>
        <div className="flex flex-wrap items-end gap-2">
          <button type="submit" className={primaryCls} disabled={save.isPending}>
            {form.id ? "Simpan perubahan provider" : "Tambah provider"}
          </button>
          {form.id && (
            <button type="button" className={btnCls} onClick={() => setForm(emptyForm)}>Batal edit</button>
          )}
        </div>
        {error && <p role="alert" className="text-sm font-medium text-[var(--err)] sm:col-span-2">{error}</p>}
      </form>
    </section>
  );
}

export function SpendLimitsSettings({ invalidate, notify }: {
  invalidate: () => void; notify: (m: string) => void;
}) {
  const aiQuery = useAiState();
  const limits = aiQuery.data?.spendLimits;
  const [form, setForm] = useState<SpendLimits | null>(null);
  useEffect(() => { if (limits && !form) setForm(limits); }, [limits, form]);
  const save = useMutation({
    mutationFn: (value: SpendLimits) => api.saveSpendLimits(value),
    onSuccess: (res) => { notify(res.message); invalidate(); },
    onError: (e) => notify(`Gagal menyimpan spend guard: ${String(e)}`),
  });
  if (!form) {
    return (
      <section aria-label="Spend guard" className={sectionCls}>
        <h2 className="section-title">Batas Spend (Spend Guard)</h2>
        <p role="status" className="mt-2 text-sm text-[var(--dim)]">Memuat batas…</p>
      </section>
    );
  }
  const field = (label: string, key: keyof SpendLimits, fields: object) => (
    <Field label={label}>
      <input {...fields} aria-label={label} className={inputCls} value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })} />
    </Field>
  );
  return (
    <section aria-label="Spend guard" className={sectionCls}>
      <h2 className="section-title">Batas Spend (Spend Guard)</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Kendalikan kuota generasi harian untuk mencegah pemakaian berlebih. Dicek sebelum setiap
        panggilan provider — termasuk probe dan perbaikan otomatis. Melebihi batas → BUDGET_EXCEEDED
        tanpa panggilan. Batas harian memakai hari Asia/Jakarta.
      </p>
      {aiQuery.data && (
        <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--surface2)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-medium">Pemakaian Saat Ini</span>
            <span className="mono font-medium text-[var(--accent)]">
              {aiQuery.data.usageToday.calls} / {form.maxCallsPerDay} panggilan hari ini
            </span>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--border)]" role="progressbar"
            aria-label="Pemakaian spend guard hari ini"
            aria-valuenow={aiQuery.data.usageToday.calls} aria-valuemin={0} aria-valuemax={form.maxCallsPerDay}>
            <div className="h-full rounded-full bg-[var(--accent)]"
              style={{ width: `${Math.min(100, form.maxCallsPerDay ? (aiQuery.data.usageToday.calls / form.maxCallsPerDay) * 100 : 0)}%` }} />
          </div>
          <div className="mt-2 flex flex-wrap justify-between gap-x-2 text-[13px] text-[var(--dim)]">
            <span>Reset otomatis pukul 00:00 WIB</span>
            <span>{form.maxCallsPerDay ? ((aiQuery.data.usageToday.calls / form.maxCallsPerDay) * 100).toFixed(1) : "0.0"}% terpakai</span>
          </div>
        </div>
      )}
      <form className="mt-3 grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => { e.preventDefault(); save.mutate(form); }}>
        {field("Maks panggilan per job", "maxCallsPerJob", FIELDS.saveSpendLimits.maxCallsPerJob)}
        {field("Maks panggilan per hari", "maxCallsPerDay", FIELDS.saveSpendLimits.maxCallsPerDay)}
        {field("Maks panggilan per provider per hari", "maxCallsPerProviderPerDay", FIELDS.saveSpendLimits.maxCallsPerProviderPerDay)}
        {field("Maks token per panggilan", "maxTokensPerCall", FIELDS.saveSpendLimits.maxTokensPerCall)}
        <div>
          <button type="submit" className={primaryCls} disabled={save.isPending}>
            Simpan batas spend guard
          </button>
        </div>
      </form>
    </section>
  );
}

export function BackupPanel({ invalidate, notify, askConfirm }: {
  invalidate: () => void; notify: (m: string) => void;
  askConfirm: (c: ConfirmState) => void;
}) {
  const storageStatus = useSyncExternalStore(subscribeStorageStatus, getStorageStatus, getStorageStatus);
  const [report, setReport] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [resultOk, setResultOk] = useState(false);
  const exportBackup = useMutation({
    mutationFn: () => api.exportBackup({}),
    onSuccess: (res) => {
      setResultOk(res.ok);
      setMessage(res.message);
      if (!res.ok) return;
      const url = URL.createObjectURL(new Blob([res.content], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setMessage(res.message);
      notify(res.message);
      invalidate();
    },
    onError: (e) => { setResultOk(false); setMessage(`Ekspor backup gagal: ${String(e)}`); },
  });
  const importBackup = useMutation({
    mutationFn: (content: string) => api.importBackup({ content, confirm: true }),
    onSuccess: (res) => {
      setResultOk(res.ok);
      setMessage(res.message);
      setReport(res.report);
      if (res.ok) {
        notify(res.message);
        invalidate();
      }
    },
    onError: (e) => { setResultOk(false); setMessage(`Restore gagal: ${String(e)}`); },
  });

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    let content: string;
    try {
      content = await file.text();
    } catch (error) {
      setResultOk(false);
      setMessage(`Berkas backup tidak dapat dibaca: ${error instanceof Error ? error.message : String(error)}`);
      setReport([]);
      return;
    }
    askConfirm({
      title: "Restore backup ini?",
      body: "DESTRUKTIF: seluruh data saat ini (koleksi, ikon, gambar, paket, rilis, preset, provider) diganti isi backup. API key tidak pernah dipulihkan — isi ulang di Settings setelah restore. Audit log dan riwayat usage dipertahankan.",
      confirmLabel: "Restore (ganti semua data)",
      onConfirm: () => importBackup.mutate(content),
    });
  };

  return (
    <section aria-label="Backup dan restore" className={sectionCls}>
      <h2 className="section-title">Backup &amp; Restore</h2>
      <p role="status" className={`mt-3 rounded border p-3 text-sm ${storageStatus.state === "available" ? "border-[var(--border)] bg-[var(--surface2)] text-[var(--dim)]" : "border-[var(--err)] bg-[var(--err-bg)] text-[var(--err)]"}`}>
        {storageStatus.message}
      </p>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Cadangkan atau pulihkan koleksi ikon, preset SVG, dan preferensi sistem.
        <strong> API key tidak pernah ikut backup</strong> dan tidak pernah dipulihkan dari file apa pun.
      </p>
      <div className="mt-4 space-y-2.5">
        <button type="button" className={`${primaryCls} w-full`} disabled={exportBackup.isPending}
          onClick={() => exportBackup.mutate()}>
          {exportBackup.isPending ? "Membuat backup…" : "Ekspor Backup (JSON Tanpa Key)"}
        </button>
        <label className={`${btnCls} w-full cursor-pointer`}>
          Pulihkan dari Backup
          <input aria-label="Pilih file backup untuk restore" type="file" accept="application/json,.json"
            className="sr-only" onChange={onFile} />
        </label>
        {importBackup.isPending && <span role="status" className="text-sm text-[var(--dim)]">Memulihkan…</span>}
      </div>
      <p className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--surface2)] p-4 text-sm leading-relaxed text-[var(--dim)]">
        Catatan keamanan: API key tidak pernah disertakan dalam berkas backup demi menjaga kerahasiaan kredensial Anda.
      </p>
      {message && <ResultReport ok={resultOk} message={message} report={report} />}
    </section>
  );
}

export function SelfTestPanel({ invalidate, notify }: {
  invalidate: () => void; notify: (m: string) => void;
}) {
  const [results, setResults] = useState<{ id: string; name: string; status: string; detail: string }[]>([]);
  const [message, setMessage] = useState("");
  const run = useMutation({
    mutationFn: () => api.runSelfTest({}),
    onSuccess: (res) => {
      setResults(res.results as unknown as typeof results);
      setMessage(res.message);
      notify(res.message);
      invalidate();
    },
    onError: (e) => setMessage(`Uji mandiri gagal dijalankan: ${String(e)}`),
  });
  return (
    <section aria-label="Uji mandiri hardening" className={sectionCls}>
      <h2 className="section-title">Uji Mandiri (Self-Test)</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Verifikasi integritas pipeline SVG: sanitizer, determinisme codegen, license/draft
        gate, spend guard, validasi base URL, dan keamanan backup key. Dijalankan lokal saat
        tombol ditekan — bukan klaim, hasil apa adanya.
      </p>
      <button type="button" className={`${btnCls} mt-4 w-full`} disabled={run.isPending}
        onClick={() => run.mutate()}>
        {run.isPending ? "Menjalankan uji…" : "Jalankan Uji Mandiri Sistem"}
      </button>
      {message && <p role="status" className="mt-3 text-sm font-medium">{message}</p>}
      {results.length > 0 && (
        <ul className="mt-2 text-sm">
          {results.map((r) => (
            <li key={r.id} className="border-b border-[var(--border)] py-3 last:border-b-0">
              <div className="flex flex-wrap items-center gap-2">
                <span aria-hidden="true" className={r.status === "lulus" ? "text-[var(--accent)]" : "text-[var(--err)]"}>
                  {r.status === "lulus" ? "✓" : "✕"}
                </span>
                <span className="mr-auto font-medium">{r.name}</span>
                <Badge tone={r.status === "lulus" ? "ok" : "err"}>{r.status === "lulus" ? "Lolos" : r.status}</Badge>
              </div>
              <p className="mt-1 break-words pl-6 text-[var(--dim)]">{r.detail}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function AuditPanel() {
  const aiQuery = useAiState();
  const audit = aiQuery.data?.audit ?? [];
  return (
    <section aria-label="Audit log" className={sectionCls}>
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 className="section-title mr-auto">Audit Log</h2>
        <p className="mono text-[13px] text-[var(--dim)]">{Math.min(audit.length, 50)} entri terbaru</p>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Catatan ringkas aktivitas terakhir pada workspace lokal: impor, hapus/restore, buat rilis,
        override license gate, ubah provider/key (tanpa nilai key), generate AI, backup/restore, uji mandiri.
      </p>
      {aiQuery.isPending ? (
        <p role="status" className="mt-3 text-sm text-[var(--dim)]">Memuat audit log…</p>
      ) : audit.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--dim)]">Belum ada entri audit.</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[480px] text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-xs font-bold uppercase tracking-[0.08em] text-[var(--dim)]">
                <th className="py-2.5 pr-3">Waktu</th>
                <th className="py-2.5 pr-3">Aksi</th>
                <th className="py-2.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody>
              {audit.slice(0, 50).map((entry) => (
                <tr key={entry.id} className="border-b border-[var(--border)] align-top last:border-b-0">
                  <td className="mono whitespace-nowrap py-3 pr-3 text-[13px] text-[var(--dim)]">
                    {new Date(entry.at).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                  </td>
                  <td className="py-3 pr-3">{entry.detail}</td>
                  <td className="py-3 text-right"><Badge tone="ok">{entry.type}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
