// Vektu — M1+M2+M3 (v1.0) sesuai dokumen v3.
// UI bahasa Indonesia, desktop-first, dark-friendly.
// Ikon SELALU dirender dari IconNode (allowlist), tidak pernah dari string
// SVG pengguna.

import {
  createElement, useEffect, useMemo, useRef, useState, useSyncExternalStore,
  type ChangeEvent, type DragEvent, type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "./fields";
import { api } from "./api";
import { useImageMetadataCollection } from "./image-metadata";
import { getStorageStatus, subscribeStorageStatus } from "./core/local-db";

const FIELDS = actionFields();
import type {
  CollectionRecord, IconRecord, ImageMetadata, JobRecord, PackageRecord, ReleaseRecord, VersionRecord,
} from "./core/actions";
import {
  ImageImport, ImageLibrary, IllustrationImport, ImagesPackageDetail,
} from "./image-studio";
import {
  AiStudio, AuditPanel, BackupPanel, ProviderSettings, SelfTestPanel, SpendLimitsSettings,
} from "./ai-studio";
import { browserSupportsAvif } from "./image-tools";
import {
  angularSelector, ciTemplate, componentName, contrastReport, ingestSvg, normalizeKebab, readZipSvgs,
  serializeSvg, targetPackageName, themedIcon, webComponentTag, zipStore,
  type IconNode, type IconStyle, type Target,
} from "./core/icon-core";

type View = "dashboard" | "library" | "collections" | "playground" | "packages" | "import" | "ai" | "settings";

interface StudioState {
  projectName: string;
  collections: CollectionRecord[];
  icons: IconRecord[];
  images: ImageMetadata[];
  imagePage: { nextCursor: string | null; total: number };
  versions: VersionRecord[];
  packages: PackageRecord[];
  releases: (Omit<ReleaseRecord, "files"> & { fileCount: number })[];
  jobs: JobRecord[];
}

const NAV: { id: View; label: string; glyph: string }[] = [
  { id: "dashboard", label: "Dashboard", glyph: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" },
  { id: "library", label: "Library", glyph: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7zM7.5 4v16" },
  { id: "collections", label: "Koleksi", glyph: "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11" },
  { id: "playground", label: "Playground", glyph: "M5 7h9M18 7h1M5 12h3M12 12h7M5 17h11M20 17h-1M14 5v4M8 10v4M16 15v4" },
  { id: "ai", label: "AI Studio", glyph: "M12 4l1.8 4.6L18 10l-4.2 1.4L12 16l-1.8-4.6L6 10l4.2-1.4zM18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" },
  { id: "import", label: "Impor", glyph: "M12 4v11M7 10l5-5 5 5M5 20h14" },
  { id: "packages", label: "Packages", glyph: "M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8" },
  { id: "settings", label: "Pengaturan", glyph: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" },
];

function NavGlyph({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <path d={d} />
    </svg>
  );
}

// ---------- render ikon dari IconNode ----------

const REACT_ATTR: Record<string, string> = {
  "class": "className",
  "stroke-width": "strokeWidth", "stroke-linecap": "strokeLinecap",
  "stroke-linejoin": "strokeLinejoin", "stroke-miterlimit": "strokeMiterlimit",
  "stroke-dasharray": "strokeDasharray", "stroke-dashoffset": "strokeDashoffset",
  "fill-opacity": "fillOpacity", "stroke-opacity": "strokeOpacity",
  "fill-rule": "fillRule", "clip-rule": "clipRule", "clip-path": "clipPath",
  "stop-color": "stopColor", "stop-opacity": "stopOpacity",
};

function NodeEl({ node }: { node: IconNode }): ReactNode {
  const [tag, attrs, kids] = node;
  const props: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(attrs)) props[REACT_ATTR[k] ?? k] = v;
  return createElement(tag, props, ...(kids ?? []).map((k, i) => <NodeEl key={i} node={k} />));
}

export function IconView({
  icon, size = 24, color = "currentColor", strokeWidth = 2,
}: {
  icon: Pick<IconRecord, "style" | "viewBox" | "node" | "name">;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  const root: Record<string, string | number> = {
    viewBox: icon.viewBox, width: size, height: size, "aria-hidden": "true",
  };
  if (icon.style === "stroke") {
    root["fill"] = "none";
    root["stroke"] = color;
    root["strokeWidth"] = strokeWidth;
    root["strokeLinecap"] = "round";
    root["strokeLinejoin"] = "round";
  } else if (icon.style === "fill") {
    root["fill"] = color;
  }
  // Multicolor: warna literal menjadi token --icon-cN dengan nilai bawaan
  // light/dark; CSS-nya merespons toggle tema aplikasi ([data-theme]),
  // prefers-color-scheme, class .dark, dan pembungkus .icon-theme-*.
  // Stroke/fill currentColor tidak menghasilkan token dan tidak berubah.
  const themed = themedIcon(icon);
  return createElement(
    "svg", root,
    ...(themed.css
      ? [createElement("style", { key: "theme" }, themed.css)]
      : []),
    ...themed.node.map((n, i) => <NodeEl key={i} node={n} />),
  );
}

// ---------- util UI ----------

function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

function downloadPng(icon: IconRecord, size = 256) {
  const theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  const svg = serializeSvg(icon, { size, theme });
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.drawImage(img, 0, 0, size, size);
      canvas.toBlob((blob) => {
        if (blob) download(`${icon.name}.png`, blob, "image/png");
      }, "image/png");
    }
    URL.revokeObjectURL(url);
  };
  img.src = url;
}

const inputCls =
  "min-h-11 w-full rounded border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-[15px] text-[var(--text)]";
const btnCls =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-[15px] font-medium text-[var(--text)] hover:border-[var(--accent)] hover:bg-[var(--surface2)] disabled:opacity-50";
const primaryCls =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded bg-[var(--accent)] px-4 py-2.5 text-[15px] font-semibold text-[var(--on-accent)] hover:opacity-90 disabled:opacity-50";
const labelCls = "mb-1.5 block text-sm font-medium text-[var(--text)]";

function Badge({ tone, children }: { tone: "ok" | "warn" | "err" | "dim"; children: ReactNode }) {
  const styles = {
    ok: "bg-[var(--ok-bg)] text-[var(--ok)]",
    warn: "bg-[var(--warn-bg)] text-[var(--warn)]",
    err: "bg-[var(--err-bg)] text-[var(--err)]",
    dim: "bg-[var(--surface2)] text-[var(--dim)]",
  } as const;
  return (
    <span className={`mono inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-semibold ${styles[tone]}`}>
      {children}
    </span>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className={labelCls}>{label}</span>
      {children}
    </label>
  );
}

function Empty({ title, hint, action }: { title: string; hint: string; action?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-10 text-center">
      <p className="font-semibold text-[var(--text)]">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-[var(--dim)]">{hint}</p>
      {action ? <div className="mt-4 flex justify-center gap-2">{action}</div> : null}
    </div>
  );
}

interface ConfirmState {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
}

// ---------- aplikasi ----------

export function App() {
  const queryClient = useQueryClient();
  const stateQuery = useQuery({
    queryKey: ["state"],
    queryFn: async () => (await api.getState({})) as unknown as StudioState,
  });
  const storageStatus = useSyncExternalStore(subscribeStorageStatus, getStorageStatus, getStorageStatus);
  const [view, setView] = useState<View>("dashboard");
  const [globalSearch, setGlobalSearch] = useState("");
  const [selectedIconId, setSelectedIconId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      const saved = window.localStorage.getItem("glyffa-theme");
      if (saved === "light" || saved === "dark") return saved;
    } catch { /* abaikan */ }
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { window.localStorage.setItem("glyffa-theme", theme); } catch { /* abaikan */ }
  }, [theme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const invalidate = () => queryClient.invalidateQueries();
  const notify = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(""), 5000);
  };

  const data = stateQuery.data;
  const openIconInLibrary = (id: string) => {
    setSelectedIconId(id);
    setView("library");
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <div className="flex w-full">
        {/* Sidebar desktop — gaya Stitch: logo IS, indikator vertikal, Pengaturan di bawah */}
        <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg)] px-4 py-6 lg:flex">
          <div className="flex items-center gap-2.5 px-2">
            <span aria-hidden="true" className="font-display flex h-10 w-10 items-center justify-center rounded bg-[var(--accent)] text-base font-bold text-[var(--on-accent)]">V</span>
            <span className="min-w-0">
              <span className="font-display block truncate text-xl font-bold leading-tight">Vektu</span>
              <span className="mono block truncate text-[11px] text-[var(--dim)]">{data?.projectName ?? "Memuat…"}</span>
            </span>
          </div>
          <nav aria-label="Navigasi utama" className="mt-9 flex flex-col gap-1">
            {NAV.filter((i) => i.id !== "settings").map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                aria-current={view === item.id ? "page" : undefined}
                className={`relative flex items-center gap-3 px-3 py-2.5 text-left text-[15px] ${
                  view === item.id
                    ? "font-semibold text-[var(--accent)] before:absolute before:inset-y-0 before:left-[-16px] before:w-[3px] before:bg-[var(--accent)]"
                    : "font-medium text-[var(--text)] hover:bg-[var(--surface2)]"
                }`}
              >
                <NavGlyph d={item.glyph} />
                {item.label}
                {item.id === "ai" && data && data.icons.some((i) => i.status === "draft" && !i.deletedAt) ? (
                  <span className="mono ml-auto rounded bg-[var(--warn-bg)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--warn)]">
                    {data.icons.filter((i) => i.status === "draft" && !i.deletedAt).length}
                  </span>
                ) : null}
              </button>
            ))}
          </nav>
          <div className="mt-auto space-y-3">
            {data && (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface2)] px-4 py-3.5">
                {view === "packages" ? (
                  <>
                    <p className="flex items-baseline justify-between text-sm font-medium">
                      Total Aset Siap
                      <span className="mono font-semibold text-[var(--accent)]">
                        {data.icons.filter((i) => !i.deletedAt).length + data.images.filter((i) => !i.deletedAt && i.kind !== "illustration").length}
                      </span>
                    </p>
                    <p className="mt-1 text-[13px] text-[var(--dim)]">
                      {data.icons.filter((i) => !i.deletedAt).length} ikon SVG &amp; {data.images.filter((i) => !i.deletedAt && i.kind !== "illustration").length} sheet gambar
                    </p>
                  </>
                ) : view === "collections" ? (
                  <>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">Ruang Kerja</p>
                    <p className="mt-1 truncate text-sm font-medium">{data.projectName}</p>
                  </>
                ) : view === "settings" ? (
                  <p className="flex items-center justify-between gap-2 text-sm font-medium">
                    Penyimpanan lokal
                    <span className={`mono inline-flex items-center gap-1.5 text-xs font-semibold ${storageStatus.state === "available" ? "text-[var(--ok)]" : storageStatus.state === "checking" ? "text-[var(--dim)]" : "text-[var(--err)]"}`}>
                      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${storageStatus.state === "available" ? "bg-[var(--ok)]" : storageStatus.state === "checking" ? "bg-[var(--dim)]" : "bg-[var(--err)]"}`} />
                      {storageStatus.state === "available" ? "Tersimpan" : storageStatus.state === "checking" ? "Memeriksa" : storageStatus.state === "migration-failure" ? "Migrasi gagal" : "Gagal"}
                    </span>
                  </p>
                ) : (
                  <>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">Status Sinkronisasi</p>
                    <p className="mt-1 flex items-center justify-between text-sm font-medium">
                      {data.icons.filter((i) => !i.deletedAt).length} ikon aktif
                    </p>
                  </>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => setView("settings")}
              aria-current={view === "settings" ? "page" : undefined}
              className={`relative flex w-full items-center gap-3 px-3 py-2.5 text-left text-[15px] ${
                view === "settings"
                  ? "font-semibold text-[var(--accent)] before:absolute before:inset-y-0 before:left-[-16px] before:w-[3px] before:bg-[var(--accent)]"
                  : "font-medium text-[var(--text)] hover:bg-[var(--surface2)]"
              }`}
            >
              <NavGlyph d={NAV.find((i) => i.id === "settings")?.glyph ?? ""} />
              Pengaturan
            </button>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          {/* Top bar */}
          <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--bg)]/95 px-4 pt-safe backdrop-blur sm:px-6">
            <div className="flex min-h-16 flex-wrap items-center gap-3 py-2.5">
              <p className="font-display flex items-center gap-2 text-base font-bold lg:hidden">
                <span aria-hidden="true" className="flex h-7 w-7 items-center justify-center rounded-md bg-[var(--accent)] text-xs font-bold text-[var(--on-accent)]">V</span>
                Vektu
              </p>
              <div className="relative order-3 w-full sm:order-1 sm:w-auto sm:max-w-[560px] sm:flex-1">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                <input
                  ref={searchRef}
                  aria-label="Pencarian global ikon"
                  placeholder={data ? `Cari ${data.icons.filter((i) => !i.deletedAt).length} ikon, koleksi, atau tag…` : "Cari ikon, koleksi, atau tag…"}
                  className={`${inputCls} min-h-10 bg-[var(--surface)] py-2 pl-10 pr-14 text-[15px]`}
                  value={globalSearch}
                  onChange={(e) => {
                    setGlobalSearch(e.target.value);
                    if (view !== "library") setView("library");
                  }}
                />
                <kbd aria-hidden="true" className="mono pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-[var(--border)] bg-[var(--surface2)] px-1.5 py-0.5 text-[11px] text-[var(--dim)]">⌘K</kbd>
              </div>
              <div className="order-2 ml-auto flex items-center gap-2 sm:order-2">
                <span role="status" title={storageStatus.message} className={`mono hidden items-center gap-1.5 rounded border px-3 py-1.5 text-[13px] font-medium sm:inline-flex ${storageStatus.state === "available" ? "border-[var(--border)] bg-[var(--accent-soft)] text-[var(--accent)]" : storageStatus.state === "checking" ? "border-[var(--border)] bg-[var(--surface2)] text-[var(--dim)]" : "border-[var(--err)] bg-[var(--err-bg)] text-[var(--err)]"}`}>
                  <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${storageStatus.state === "available" ? "bg-[var(--accent)]" : storageStatus.state === "checking" ? "bg-[var(--dim)]" : "bg-[var(--err)]"}`} />
                  {storageStatus.state === "available" ? "Tersimpan lokal" : storageStatus.state === "checking" ? "Memeriksa penyimpanan" : storageStatus.state === "migration-failure" ? "Migrasi penyimpanan gagal" : "Penyimpanan gagal"}
                </span>
                <span className="mono hidden items-center gap-1.5 rounded border border-[var(--border)] bg-[var(--accent-soft)] px-3 py-1.5 text-[13px] font-medium text-[var(--accent)] sm:inline-flex">
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
                  Local-first
                </span>
                <button
                  type="button"
                  className="inline-flex h-10 w-10 items-center justify-center rounded border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--accent)]"
                  aria-label={theme === "dark" ? "Beralih ke mode terang" : "Beralih ke mode gelap"}
                  aria-pressed={theme === "dark"}
                  onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
                >
                  {theme === "dark" ? (
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" /></svg>
                  ) : (
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z" /></svg>
                  )}
                </button>
              </div>
            </div>
            {/* Nav mobile */}
            <nav aria-label="Navigasi utama" tabIndex={0} className="flex flex-nowrap gap-1.5 overflow-x-auto overscroll-x-contain pb-3 lg:hidden">
              {NAV.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setView(item.id)}
                  aria-current={view === item.id ? "page" : undefined}
                  className={`shrink-0 rounded border px-3 py-1.5 text-sm font-medium ${
                    view === item.id
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
                      : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          </header>

          <main className="mx-auto w-full max-w-[1280px] px-4 py-6 pb-24 sm:px-6">
            {stateQuery.isPending ? (
              <p role="status" className="py-16 text-center text-sm text-[var(--dim)]">
                Memuat studio…
              </p>
            ) : stateQuery.error || !data ? (
              <Empty
                title="Gagal memuat data"
                hint={stateQuery.error instanceof Error ? stateQuery.error.message : "State studio tidak bisa diambil. Coba muat ulang."}
                action={
                  <button type="button" className={primaryCls} onClick={() => stateQuery.refetch()}>
                    Coba lagi
                  </button>
                }
              />
            ) : (
              <>
                {view === "dashboard" && (
                  <Dashboard data={data} go={setView} openIcon={openIconInLibrary} />
                )}
                {view === "library" && (
                  <Library
                    data={data}
                    search={globalSearch}
                    setSearch={setGlobalSearch}
                    selectedIconId={selectedIconId}
                    openIcon={setSelectedIconId}
                    invalidate={invalidate}
                    notify={notify}
                    askConfirm={setConfirm}
                    go={setView}
                  />
                )}
                {view === "collections" && (
                  <Collections data={data} invalidate={invalidate} notify={notify} askConfirm={setConfirm} />
                )}
                {view === "playground" && <Playground data={data} notify={notify} />}
                {view === "packages" && (
                  <Packages data={data} invalidate={invalidate} notify={notify} askConfirm={setConfirm} />
                )}
                {view === "import" && (
                  <ImportView data={data} invalidate={invalidate} notify={notify} go={setView} />
                )}
                {view === "ai" && (
                  <AiStudio data={data} invalidate={invalidate} notify={notify} askConfirm={setConfirm} goImport={() => setView("import")} />
                )}
                {view === "settings" && (
                  <Settings data={data} invalidate={invalidate} notify={notify} askConfirm={setConfirm} />
                )}
              </>
            )}
          </main>
        </div>
      </div>

      {confirm && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label={confirm.title}>
          <div className="w-full max-w-md rounded-lg bg-[var(--surface)] p-5 pb-safe">
            <h2 className="text-base font-bold">{confirm.title}</h2>
            <p className="mt-2 text-sm text-[var(--dim)]">{confirm.body}</p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className={btnCls} onClick={() => setConfirm(null)}>
                Batal
              </button>
              <button
                type="button"
                className="inline-flex items-center rounded-lg bg-[var(--err)] px-3 py-2 text-sm font-semibold text-white"
                onClick={() => {
                  confirm.onConfirm();
                  setConfirm(null);
                }}
              >
                {confirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {notice && (
        <div role="status" className="fixed inset-x-4 bottom-safe-offset-4 z-50 mx-auto max-w-md rounded-lg bg-[var(--text)] px-4 py-3 text-center text-sm font-medium text-[var(--bg)] shadow-lg">
          {notice}
        </div>
      )}
    </div>
  );
}

type Go = (v: View) => void;

// ---------- Dashboard ----------

function collectionDescription(c: CollectionRecord): string {
  const n = c.name.toLowerCase();
  if (n.includes("bauhaus")) return "Bentuk geometris murni dengan konstruksi grid rasional dan kontras tajam.";
  if (n.includes("pixel")) return "Ikon bitmap berbasis piksel presisi untuk antarmuka retro dan terminal.";
  if (n.includes("blueprint")) return "Garis gambar teknik dengan aksen garis putus-putus dan presisi arsitektural.";
  if (n.includes("duotone")) return "Kombinasi stroke tegas dan lapisan isi transparan untuk hierarki visual.";
  if (n.includes("hand")) return "Garis sketsa tangan yang hangat dengan goresan tidak sempurna yang disengaja.";
  if (n.includes("contoh")) return "Garis tunggal bersih dengan keterbacaan tinggi untuk sistem UI modern.";
  return `Koleksi gaya ${c.style} pada grid ${c.grid}px dengan stroke ${c.strokeWidth}px.`;
}

function collectionTagline(c: CollectionRecord): string {
  const n = c.name.toLowerCase();
  if (n.includes("bauhaus")) return "Geometris Bold";
  if (n.includes("pixel")) return "Grid Piksel";
  if (n.includes("blueprint")) return "Garis Teknis";
  if (n.includes("duotone")) return "Duotone Lembut";
  if (n.includes("hand")) return "Sketsa Tangan";
  if (n.includes("contoh")) return "Stroke Minimalis";
  return `${c.style} · grid ${c.grid}px`;
}

function Dashboard({ data, go, openIcon }: { data: StudioState; go: Go; openIcon: (id: string) => void }) {
  const [formatFilter, setFormatFilter] = useState<"semua" | "SVG" | "React">("semua");
  const active = data.icons.filter((i) => !i.deletedAt);
  const lintErrors = active.filter((i) => i.lintStatus === "error");
  const licenseBad = active.filter(
    (i) => !i.metadata.license.trim() || i.metadata.license.toLowerCase() === "unknown" || !i.metadata.source.trim(),
  );
  const drafts = active.filter((i) => i.status === "draft");
  const activeImages = data.images.filter((i) => !i.deletedAt && i.kind !== "illustration");
  const newest = [...active].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 4);
  const pipelineOk = lintErrors.length === 0 && licenseBad.length === 0;
  const styleCode = (name: string) =>
    name.toLowerCase().includes("bauhaus") ? "GEO"
    : name.toLowerCase().includes("pixel") ? "PXL"
    : name.toLowerCase().includes("blueprint") ? "CAD"
    : name.toLowerCase().includes("duotone") ? "DUO"
    : name.toLowerCase().includes("hand") ? "SKT"
    : "STR";
  const featured = [...data.collections]
    .sort((a, b) => {
      const rank = (c: CollectionRecord) => {
        const n = c.name.toLowerCase();
        if (n.includes("bauhaus")) return 0;
        if (n.includes("pixel")) return 1;
        if (n.includes("blueprint")) return 2;
        return 3;
      };
      return rank(a) - rank(b);
    })
    .slice(0, 3);
  const heroOf = (icons: IconRecord[]) =>
    icons.find((i) => /^(home|sun|heart|star|shield)-/.test(i.name)) ?? icons[0];

  return (
    <div className="space-y-10">
      <div className="grid gap-4 lg:grid-cols-12">
        <section aria-label="Aksi cepat" className="panel lg:col-span-6">
          <div className="flex items-baseline justify-between">
            <h2 className="text-xs font-bold uppercase tracking-[0.08em]">Aksi Cepat</h2>
            <span className="mono text-[13px] text-[var(--dim)]">Workflow</span>
          </div>
          <div className="mt-5 flex flex-wrap gap-2.5">
            <button type="button" className={primaryCls} onClick={() => go("import")}>
              <NavGlyph d="M12 16V4m0 0 4 4m-4-4L8 8M4 16v4h16v-4" /> Impor SVG
            </button>
            <button type="button" className={btnCls} onClick={() => go("ai")}>
              <NavGlyph d="M12 4l1.8 4.6L18 10l-4.2 1.4L12 16l-1.8-4.6L6 10l4.2-1.4z" />
              Buat AI{drafts.length ? ` (${drafts.length} draf)` : ""}
            </button>
            <button type="button" className={btnCls} onClick={() => go("playground")}>
              <NavGlyph d="M5 7h9M18 7h1M5 12h3M12 12h7M5 17h11M20 17h-1M14 5v4M8 10v4M16 15v4" /> Buka Playground
            </button>
            <button type="button" className={btnCls} onClick={() => go("packages")}>
              <NavGlyph d="M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8" /> Rilis Paket
            </button>
          </div>
        </section>

        <section aria-label="Inventaris studio" className="panel lg:col-span-3">
          <h2 className="text-xs font-bold uppercase tracking-[0.08em]">Inventaris Studio</h2>
          <div className="mt-8 flex items-end">
            <p className="pr-5">
              <span className="block text-[32px] font-semibold leading-none">{active.length}</span>
              <span className="mt-1.5 block text-[13px] text-[var(--dim)]">Ikon</span>
            </p>
            <p className="border-l border-[var(--border)] px-5">
              <span className="block text-[32px] font-semibold leading-none">{data.collections.length}</span>
              <span className="mt-1.5 block text-[13px] text-[var(--dim)]">Koleksi</span>
            </p>
            <p className="border-l border-[var(--border)] pl-5">
              <span className="block text-[32px] font-semibold leading-none">{activeImages.length}</span>
              <span className="mt-1.5 block text-[13px] text-[var(--dim)]">Sheet</span>
            </p>
          </div>
        </section>

        <section aria-label="Pipeline keamanan" className="panel lg:col-span-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-[0.08em]">Pipeline Keamanan</h2>
            {pipelineOk ? <Badge tone="ok">Lolos</Badge> : <Badge tone="warn">Perhatian</Badge>}
          </div>
          <p className="mt-8 text-[17px] font-medium">Sanitizer &amp; Linter</p>
          <p className="mono mt-1.5 text-[13px] text-[var(--dim)]">
            L001–L015 {pipelineOk ? "Lolos" : "Perhatian"} · {lintErrors.length} Galat
            {licenseBad.length > 0 ? ` · ${licenseBad.length} lisensi belum lengkap` : ""}
            {drafts.length > 0 ? ` · ${drafts.length} draf AI` : ""}
          </p>
        </section>
      </div>

      {featured.length > 0 && (
        <section aria-label="Sorotan koleksi gaya">
          <p className="eyebrow">Kurasi Sistem Desain</p>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-2">
            <h2 className="font-display mr-auto text-[28px] font-bold leading-tight">Sorotan Koleksi Gaya</h2>
            <button type="button" className="inline-flex items-center gap-1.5 text-[15px] font-medium text-[var(--accent)] hover:underline" onClick={() => go("collections")}>
              Lihat Semua Koleksi <span aria-hidden="true">→</span>
            </button>
          </div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {featured.map((c, idx) => {
              const icons = active.filter((i) => i.collectionId === c.id);
              const hero = heroOf(icons);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => go("collections")}
                  aria-label={`Buka koleksi ${c.name}, ${icons.length} ikon`}
                  className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] text-left transition-colors hover:border-[var(--accent)]"
                >
                  <span className="grid-paper relative flex h-52 items-center justify-center border-b border-[var(--border)]">
                    <span className="mono absolute left-4 top-4 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--dim)]">
                      {String(idx + 1).padStart(2, "0")} / {styleCode(c.name)}
                    </span>
                    {hero ? <IconView icon={hero} size={96} strokeWidth={c.strokeWidth} /> : <span className="text-sm text-[var(--dim)]">Belum ada ikon</span>}
                  </span>
                  <span className="flex items-center gap-2 p-5">
                    <span className="mr-auto min-w-0">
                      <span className="font-display block truncate text-xl font-bold">{c.name}</span>
                      <span className="mt-0.5 block text-sm text-[var(--dim)]">{collectionTagline(c)}</span>
                    </span>
                    <span className="mono shrink-0 rounded border border-[var(--border)] bg-[var(--surface2)] px-2.5 py-1.5 text-[13px]">{icons.length} Ikon</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {newest.length > 0 && (
        <section aria-label="Galeri ikon terbaru">
          <p className="flex flex-wrap items-center gap-2.5 text-xs font-bold uppercase tracking-[0.08em]">
            Jadwal Riset Tren
            <span className="mono rounded bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-medium normal-case tracking-normal text-[var(--accent)]">Local-first</span>
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <h2 className="font-display mr-auto text-[28px] font-bold leading-tight">Galeri Ikon Terbaru</h2>
            <div className="flex gap-1.5" role="group" aria-label="Filter format ikon terbaru">
              {(["semua", "SVG", "React"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  className="chip"
                  aria-pressed={formatFilter === f}
                  onClick={() => setFormatFilter(f)}
                >
                  {f === "semua" ? "Semua" : f}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
            {newest.map((icon) => (
              <button
                key={icon.id}
                type="button"
                onClick={() => openIcon(icon.id)}
                aria-label={`Buka detail ikon ${icon.name} di Library`}
                className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] text-left transition-colors hover:border-[var(--accent)]"
              >
                <span className="relative flex h-48 items-center justify-center">
                  {Date.now() - new Date(icon.createdAt).getTime() < 48 * 3600 * 1000 && (
                    <span className="absolute left-4 top-4 rounded bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--accent)]">Baru</span>
                  )}
                  <IconView icon={icon} size={72} />
                </span>
                <span className="block border-t border-[var(--border)] p-4">
                  <span className="mono block truncate text-[15px] font-medium" title={icon.name}>{icon.name}</span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="mr-auto text-[13px] text-[var(--dim)]">{data.collections.find((c) => c.id === icon.collectionId)?.name ?? "—"}</span>
                    {(formatFilter === "semua" || formatFilter === "SVG") && (
                      <span className="mono rounded border border-[var(--border)] bg-[var(--surface2)] px-1.5 py-0.5 text-[11px] text-[var(--dim)]">SVG</span>
                    )}
                    {(formatFilter === "semua" || formatFilter === "React") && (
                      <span className="mono rounded border border-[var(--border)] bg-[var(--surface2)] px-1.5 py-0.5 text-[11px] text-[var(--dim)]">React</span>
                    )}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

// ---------- Library ----------

function Library({
  data, search, setSearch, selectedIconId, openIcon, invalidate, notify, askConfirm, go,
}: {
  data: StudioState;
  search: string;
  setSearch: (s: string) => void;
  selectedIconId: string | null;
  openIcon: (id: string) => void;
  invalidate: () => void;
  notify: (m: string) => void;
  askConfirm: (c: ConfirmState) => void;
  go: Go;
}) {
  const imageCountsQuery = useQuery({
    queryKey: ["image-metadata-counts"],
    queryFn: () => api.getImageMetadataCounts({}),
  });
  const [tab, setTab] = useState<"ikon" | "gambar" | "ilustrasi">("ikon");
  const [collectionId, setCollectionId] = useState("all");
  const [category, setCategory] = useState("all");
  const [lintFilter, setLintFilter] = useState("all");
  const [licenseFilter, setLicenseFilter] = useState("all");
  const [sort, setSort] = useState("name");
  const [trash, setTrash] = useState(false);
  const [favOnly, setFavOnly] = useState(false);
  const [draftOnly, setDraftOnly] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkTag, setBulkTag] = useState("");
  const [bulkCollection, setBulkCollection] = useState("");

  const categories = useMemo(
    () => [...new Set(data.icons.flatMap((i) => i.metadata.categories))].sort(),
    [data.icons],
  );
  const licenses = useMemo(
    () => [...new Set(data.icons.map((i) => i.metadata.license || "unknown"))].sort(),
    [data.icons],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = data.icons.filter((i) => (trash ? i.deletedAt : !i.deletedAt));
    if (collectionId !== "all") list = list.filter((i) => i.collectionId === collectionId);
    if (category !== "all") list = list.filter((i) => i.metadata.categories.includes(category));
    if (lintFilter !== "all") list = list.filter((i) => i.lintStatus === lintFilter);
    if (licenseFilter !== "all") list = list.filter((i) => (i.metadata.license || "unknown") === licenseFilter);
    if (favOnly) list = list.filter((i) => i.favorite);
    if (draftOnly) list = list.filter((i) => i.status === "draft");
    if (q) {
      list = list.filter(
        (i) =>
          i.name.includes(q) ||
          i.metadata.tags.some((t) => t.toLowerCase().includes(q)) ||
          i.metadata.aliases.some((a) => a.includes(q)) ||
          i.lint.some((l) => l.id.toLowerCase().includes(q)),
      );
    }
    const sorted = [...list];
    if (sort === "name") sorted.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === "updated") sorted.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    else if (sort === "lint") sorted.sort((a, b) => a.lintStatus.localeCompare(b.lintStatus));
    return sorted;
  }, [data.icons, search, collectionId, category, lintFilter, licenseFilter, sort, trash, favOnly, draftOnly]);

  const inspected =
    filtered.find((i) => i.id === selectedIconId) ??
    data.icons.find((i) => i.id === selectedIconId && (trash ? i.deletedAt : !i.deletedAt)) ??
    filtered[0] ??
    null;

  const bulk = useMutation({
    mutationFn: (args: { action: "tag" | "move" | "delete" | "restore"; value?: string }) =>
      api.bulkIcons({ ids: [...selected], action: args.action, value: args.value }),
    onSuccess: (res) => {
      notify(res.message);
      setSelected(new Set());
      invalidate();
    },
    onError: (e) => notify(`Aksi massal gagal: ${String(e)}`),
  });
  const fav = useMutation({
    mutationFn: (args: { id: string; favorite: boolean }) => api.setFavorite(args),
    onSuccess: invalidate,
    onError: (e) => notify(`Gagal mengubah favorite: ${String(e)}`),
  });

  const toggleSelect = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="space-y-5">
      {/* Toolbar: chip koleksi + Favorit/Draf/Sampah (layar Library Stitch) */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter cepat koleksi">
          {[{ id: "all", name: "Semua" }, ...data.collections].map((c) => (
            <button
              key={c.id}
              type="button"
              className="chip"
              aria-pressed={collectionId === c.id}
              onClick={() => setCollectionId(c.id)}
            >
              {c.name}
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap gap-1.5">
          <button type="button" className="chip" aria-pressed={favOnly} onClick={() => setFavOnly(!favOnly)}>
            <span aria-hidden="true">{favOnly ? "★" : "☆"}</span> Favorit
          </button>
          <button type="button" className="chip" aria-pressed={draftOnly} onClick={() => setDraftOnly(!draftOnly)}>
            Draf
          </button>
          <button
            type="button"
            className="chip"
            aria-pressed={trash}
            onClick={() => { setTrash(!trash); setSelected(new Set()); }}
          >
            {trash ? "Kembali ke Library" : `Sampah (${data.icons.filter((i) => i.deletedAt).length})`}
          </button>
        </div>
      </div>

      <div role="tablist" aria-label="Jenis aset" className="flex flex-wrap gap-1.5">
        {([
          ["ikon", `Ikon (${data.icons.filter((i) => !i.deletedAt).length})`],
          ["gambar", `Gambar (${(imageCountsQuery.data?.activeByKind.image ?? 0) + (imageCountsQuery.data?.activeByKind["source-sheet"] ?? 0)})`],
          ["ilustrasi", `Ilustrasi SVG (${imageCountsQuery.data?.activeByKind.illustration ?? 0})`],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className="chip"
            data-active={tab === id}
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
        <button type="button" className={`${primaryCls} ml-auto`} onClick={() => go("import")}>
          Impor aset
        </button>
      </div>

      {tab !== "ikon" ? (
        <ImageLibrary
          images={data.images}
          imagePage={data.imagePage}
          collections={data.collections}
          kindTab={tab}
          search={search}
          invalidate={invalidate}
          notify={notify}
          askConfirm={askConfirm}
          goImport={() => go("import")}
        />
      ) : (
        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
          <div className="min-w-0 space-y-5">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h1 className="font-display text-[28px] font-bold leading-tight">Galeri Ikon</h1>
              <p className="mr-auto text-sm text-[var(--dim)]">
                {filtered.length} aset · ukuran pratinjau 72px
              </p>
              <p className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--dim)]">
                Grid Swiss 4 Kolom
              </p>
            </div>

            <details className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
              <summary className="cursor-pointer text-sm font-semibold">Filter lanjutan &amp; pengurutan</summary>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="Pencarian nama/tag/alias/kode lint">
                  <input className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="mis. heart atau L004" />
                </Field>
                <Field label="Koleksi">
                  <select aria-label="Filter koleksi" className={inputCls} value={collectionId} onChange={(e) => setCollectionId(e.target.value)}>
                    <option value="all">Semua koleksi</option>
                    {data.collections.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Kategori">
                  <select aria-label="Filter kategori" className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)}>
                    <option value="all">Semua kategori</option>
                    {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </Field>
                <Field label="Urutkan">
                  <select aria-label="Urutkan ikon" className={inputCls} value={sort} onChange={(e) => setSort(e.target.value)}>
                    <option value="name">Nama A–Z</option>
                    <option value="updated">Terbaru diubah</option>
                    <option value="lint">Status lint</option>
                  </select>
                </Field>
                <Field label="Status lint">
                  <select aria-label="Filter status lint" className={inputCls} value={lintFilter} onChange={(e) => setLintFilter(e.target.value)}>
                    <option value="all">Semua status</option>
                    <option value="clean">Bersih</option>
                    <option value="warning">Peringatan</option>
                    <option value="error">Error</option>
                  </select>
                </Field>
                <Field label="Lisensi">
                  <select aria-label="Filter lisensi" className={inputCls} value={licenseFilter} onChange={(e) => setLicenseFilter(e.target.value)}>
                    <option value="all">Semua lisensi</option>
                    {licenses.map((l) => <option key={l} value={l}>{l}</option>)}
                  </select>
                </Field>
              </div>
            </details>

            {selected.size > 0 && (
              <div className="panel flex flex-wrap items-center gap-2" aria-label="Aksi massal">
                <span className="text-sm font-semibold">{selected.size} ikon dipilih</span>
                <input
                  aria-label="Tag untuk aksi massal"
                  className="min-h-11 w-36 rounded border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  {...FIELDS.bulkIcons.value} placeholder="tag baru"
                  value={bulkTag}
                  onChange={(e) => setBulkTag(e.target.value)}
                />
                <button type="button" className={btnCls} disabled={!bulkTag.trim() || bulk.isPending}
                  onClick={() => bulk.mutate({ action: "tag", value: bulkTag.trim() })}>
                  Tambah tag
                </button>
                <select aria-label="Koleksi tujuan aksi massal" className="min-h-11 rounded border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  value={bulkCollection} onChange={(e) => setBulkCollection(e.target.value)}>
                  <option value="">Pindah ke koleksi…</option>
                  {data.collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <button type="button" className={btnCls} disabled={!bulkCollection || bulk.isPending}
                  onClick={() => bulk.mutate({ action: "move", value: bulkCollection })}>
                  Pindah
                </button>
                {trash ? (
                  <button type="button" className={btnCls} disabled={bulk.isPending}
                    onClick={() => bulk.mutate({ action: "restore" })}>
                    Restore terpilih
                  </button>
                ) : (
                  <button
                    type="button" className={btnCls} disabled={bulk.isPending}
                    onClick={() =>
                      askConfirm({
                        title: "Hapus ikon terpilih?",
                        body: `${selected.size} ikon dipindah ke trash dan bisa di-restore.`,
                        confirmLabel: "Pindah ke trash",
                        onConfirm: () => bulk.mutate({ action: "delete" }),
                      })
                    }
                  >
                    Hapus terpilih
                  </button>
                )}
                <button type="button" className={btnCls} onClick={() => setSelected(new Set())}>
                  Batal pilih
                </button>
              </div>
            )}

            {filtered.length === 0 ? (
              <Empty
                title={trash ? "Trash kosong" : "Tidak ada ikon yang cocok"}
                hint={trash ? "Ikon yang dihapus lunak akan muncul di sini dan bisa di-restore." : "Ubah filter/pencarian, atau impor SVG baru ke library."}
                action={!trash ? <button type="button" className={primaryCls} onClick={() => go("import")}>Impor SVG</button> : undefined}
              />
            ) : (
              <div className="grid grid-cols-2 gap-4 md:grid-cols-3 2xl:grid-cols-4">
                {filtered.map((icon) => (
                  <div
                    key={icon.id}
                    className={`rounded-lg border bg-[var(--surface)] p-3 transition-colors ${
                      inspected?.id === icon.id
                        ? "border-[var(--accent)] ring-1 ring-[var(--accent)]"
                        : "border-[var(--border)] hover:border-[var(--accent)]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                        {icon.lint.length > 0 ? (
                          <Badge tone={icon.lintStatus === "error" ? "err" : "warn"}>{icon.lint[0]?.id}</Badge>
                        ) : (
                          <Badge tone="ok">Lolos</Badge>
                        )}
                        {contrastReport(icon).warnings.length > 0 && (
                          <Badge tone="warn">kontras</Badge>
                        )}
                      </span>
                      <span className="ml-auto flex shrink-0 items-center gap-1">
                        <label className="flex items-center" title="Pilih untuk aksi massal">
                          <input
                            type="checkbox"
                            aria-label={`Pilih ikon ${icon.name}`}
                            checked={selected.has(icon.id)}
                            onChange={() => toggleSelect(icon.id)}
                            className="h-4 w-4"
                          />
                        </label>
                        <button
                          type="button"
                          aria-label={icon.favorite ? `Lepas favorite ${icon.name}` : `Tandai favorite ${icon.name}`}
                          aria-pressed={icon.favorite}
                          className={`px-1 text-lg leading-none ${icon.favorite ? "text-[var(--accent)]" : "text-[var(--dim)]"}`}
                          onClick={() => fav.mutate({ id: icon.id, favorite: !icon.favorite })}
                        >
                          {icon.favorite ? "★" : "☆"}
                        </button>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openIcon(icon.id)}
                      aria-label={`Inspeksi ikon ${icon.name}`}
                      aria-pressed={inspected?.id === icon.id}
                      className="grid-paper mt-2.5 flex h-28 w-full items-center justify-center rounded border border-[var(--border)] bg-[var(--surface2)]"
                    >
                      <IconView icon={icon} size={56} />
                    </button>
                    <div className="mt-3 border-t border-[var(--border)] pt-2.5">
                      <p className="mono truncate text-[13px] font-medium" title={icon.name}>{icon.name}</p>
                      <p className="mt-0.5 text-xs text-[var(--dim)]">
                        {icon.style} · {data.collections.find((c) => c.id === icon.collectionId)?.name ?? "—"}
                        {icon.status === "draft" ? " · draf AI" : ""}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Panel inspektor kanan tetap (layar Library & Inspektor Stitch) */}
          {inspected ? (
            <IconInspector
              key={`${inspected.id}-${inspected.revision}`}
              data={data}
              icon={inspected}
              invalidate={invalidate}
              notify={notify}
              askConfirm={askConfirm}
            />
          ) : (
            <aside aria-label="Inspektor ikon" className="panel">
              <p className="font-semibold">Belum ada ikon untuk diinspeksi</p>
              <p className="mt-1 text-sm text-[var(--dim)]">Impor SVG atau ubah filter untuk melihat inspektor anatomi &amp; token SVG.</p>
            </aside>
          )}
        </div>
      )}
    </div>
  );
}

// ---------- Koleksi ----------

function Collections({
  data, invalidate, notify, askConfirm,
}: {
  data: StudioState;
  invalidate: () => void;
  notify: (m: string) => void;
  askConfirm: (c: ConfirmState) => void;
}) {
  const defaultId =
    data.collections.find((c) => c.name.toLowerCase().includes("bauhaus"))?.id ??
    data.collections[0]?.id ??
    "new";
  const [editingId, setEditingId] = useState<string>(defaultId);
  const editing = data.collections.find((c) => c.id === editingId) ?? null;

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteCollection({ id }),
    onSuccess: (res) => { notify(res.message); invalidate(); },
    onError: (e) => notify(`Gagal menghapus koleksi: ${String(e)}`),
  });

  const exportZip = (collection: CollectionRecord) => {
    const icons = data.icons.filter((i) => i.collectionId === collection.id && !i.deletedAt);
    if (!icons.length) { notify("Koleksi kosong, tidak ada yang diekspor."); return; }
    const files = icons.map((i) => ({ path: `${i.name}.svg`, content: `${serializeSvg(i, { strokeWidth: collection.strokeWidth, theme: "auto" })}\n` }));
    download(`${normalizeKebab(collection.name) || "koleksi"}.zip`, zipStore(files) as BlobPart, "application/zip");
    notify(`${icons.length} SVG diekspor sebagai ZIP.`);
  };
  const exportLint = (collection: CollectionRecord) => {
    const icons = data.icons.filter((i) => i.collectionId === collection.id && !i.deletedAt);
    const report = icons.map((i) => ({ name: i.name, status: i.lintStatus, hash: i.canonicalHash, issues: i.lint }));
    download(`laporan-lint-${normalizeKebab(collection.name)}.json`, JSON.stringify(report, null, 2), "application/json");
  };

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
      <div className="min-w-0 space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="mr-auto">
            <h1 className="font-display text-[28px] font-bold leading-tight">Koleksi Gaya</h1>
            <p className="mt-1 text-[15px] text-[var(--dim)]">
              {data.collections.length} Koleksi Aktif · {data.icons.filter((i) => !i.deletedAt).length} Total Ikon
            </p>
          </span>
          <button type="button" className={primaryCls} onClick={() => setEditingId("new")}>
            + Buat Koleksi Baru
          </button>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          {data.collections.map((c) => {
            const icons = data.icons.filter((i) => i.collectionId === c.id && !i.deletedAt);
            const activeCard = editingId === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setEditingId(c.id)}
                aria-label={`Pilih koleksi ${c.name}, ${icons.length} ikon`}
                aria-pressed={activeCard}
                className={`overflow-hidden rounded-lg border bg-[var(--surface)] text-left transition-colors ${
                  activeCard
                    ? "border-[var(--accent)] ring-1 ring-[var(--accent)]"
                    : "border-[var(--border)] hover:border-[var(--accent)]"
                }`}
              >
                <span className="grid-paper relative flex h-44 items-center justify-center gap-10 border-b border-[var(--border)] px-4">
                  {activeCard && (
                    <span className="absolute right-4 top-4 rounded bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--accent)]">
                      Aktif
                    </span>
                  )}
                  {icons.slice(0, 3).map((i) => (
                    <IconView key={i.id} icon={i} size={56} strokeWidth={c.strokeWidth} />
                  ))}
                  {icons.length === 0 && <span className="text-sm text-[var(--dim)]">Belum ada ikon</span>}
                </span>
                <span className="block p-5">
                  <span className="flex flex-wrap items-baseline gap-2">
                    <span className="font-display mr-auto text-xl font-bold">{c.name}</span>
                    <span className="mono text-[13px] text-[var(--dim)]">{icons.length} ikon</span>
                  </span>
                  <span className="mt-1.5 block text-sm leading-relaxed text-[var(--dim)]">
                    {collectionDescription(c)}
                  </span>
                  <span className="mt-4 flex flex-wrap items-center gap-2">
                    <span className="mono rounded border border-[var(--border)] bg-[var(--surface2)] px-2.5 py-1.5 text-[13px]">
                      {c.grid}px · {c.strokeWidth.toFixed(1)}px stroke
                    </span>
                    <span className="mono rounded border border-[var(--border)] bg-[var(--surface2)] px-2.5 py-1.5 text-[13px]">
                      Light/dark · {c.style === "multicolor" ? "token --icon-cN" : "currentColor"}
                    </span>
                    {icons.some((i) => contrastReport(i).warnings.length > 0) && (
                      <Badge tone="warn">
                        {icons.filter((i) => contrastReport(i).warnings.length > 0).length} peringatan kontras
                      </Badge>
                    )}
                    {activeCard && (
                      <span className="ml-auto text-sm font-semibold text-[var(--accent)]">Terpilih</span>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Inspektor gaya kanan tetap (layar Koleksi Stitch) */}
      <aside
        aria-label="Inspektor gaya koleksi"
        className="min-w-0 border-[var(--border)] bg-[var(--surface2)] p-5 sm:p-6 xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto xl:border-l"
      >
        <CollectionForm
          key={editingId}
          initial={editing}
          close={() => setEditingId(defaultId)}
          invalidate={invalidate}
          notify={notify}
          onSaved={(id) => setEditingId(id)}
          actions={editing ? (
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className={btnCls} onClick={() => exportZip(editing)}>Unduh ZIP SVG</button>
              <button type="button" className={btnCls} onClick={() => exportLint(editing)}>Laporan lint JSON</button>
              <button
                type="button" className={btnCls}
                onClick={() =>
                  askConfirm({
                    title: `Hapus koleksi "${editing.name}"?`,
                    body: data.icons.some((i) => i.collectionId === editing.id && !i.deletedAt)
                      ? "Koleksi masih berisi ikon; penghapusan ditolak sampai ikon dipindah/dihapus permanen."
                      : "Koleksi kosong ini akan dihapus.",
                    confirmLabel: "Hapus koleksi",
                    onConfirm: () => remove.mutate(editing.id),
                  })
                }
              >
                Hapus
              </button>
            </div>
          ) : undefined}
        />
      </aside>
    </div>
  );
}

function CollectionForm({
  initial, close, invalidate, notify, onSaved, actions,
}: {
  initial: CollectionRecord | null;
  close: () => void;
  invalidate: () => void;
  notify: (m: string) => void;
  onSaved: (id: string) => void;
  actions?: ReactNode;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [grid, setGrid] = useState(initial?.grid ?? 24);
  const [style, setStyle] = useState<IconStyle>(initial?.style ?? "stroke");
  const [strokeWidth, setStrokeWidth] = useState(initial?.strokeWidth ?? 2);
  const [linecap, setLinecap] = useState(initial?.linecap ?? "round");
  const [linejoin, setLinejoin] = useState(initial?.linejoin ?? "round");
  const [padding, setPadding] = useState(initial?.padding ?? 1);
  const [precision, setPrecision] = useState(initial?.precision ?? 3);
  const [budgetBytes, setBudgetBytes] = useState(initial?.budgetBytes ?? 2048);
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: () =>
      api.saveCollection({
        id: initial?.id, name: name.trim(), grid, style, strokeWidth,
        linecap: linecap as "butt" | "round" | "square",
        linejoin: linejoin as "miter" | "round" | "bevel",
        padding, precision, budgetBytes,
      }),
    onSuccess: (res) => {
      if (!res.ok) { setError(res.message); return; }
      notify(res.message);
      invalidate();
      onSaved(res.id);
    },
    onError: (e) => setError(String(e)),
  });

  const gridOptions = [...new Set([16, 24, 32, grid])].sort((a, b) => a - b);
  const strokeOptions = [...new Set([1.5, 2, 2.5, strokeWidth])].sort((a, b) => a - b);
  const padOptions = [...new Set([0, 1, 2, padding])].sort((a, b) => a - b);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) { setError("Nama koleksi wajib diisi."); return; }
        save.mutate();
      }}
    >
      <p className="eyebrow">Inspektor Gaya</p>
      <h2 className="font-display mt-1.5 border-b border-[var(--border)] pb-4 text-[22px] font-bold leading-tight">
        {initial ? `Konfigurasi: ${initial.name}` : "Koleksi Baru"}
      </h2>

      <div className="mt-5 space-y-5">
        <Field label="Nama Koleksi">
          <input {...FIELDS.saveCollection.name} className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div>
          <p className="mb-1.5 text-sm font-medium">Deskripsi</p>
          <p className="rounded border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3 text-sm leading-relaxed text-[var(--dim)]">
            {initial
              ? collectionDescription(initial)
              : "Koleksi gaya baru: atur grid, gaya visual, dan stroke di bawah, lalu simpan konfigurasi."}
          </p>
        </div>
        <div>
          <p className="mb-1.5 text-sm font-medium">Konfigurasi Grid</p>
          <div className="seg" role="group" aria-label="Konfigurasi grid koleksi">
            {gridOptions.map((g) => (
              <button key={g} type="button" aria-pressed={grid === g} onClick={() => setGrid(g)}>
                {g}px
              </button>
            ))}
          </div>
        </div>
        <Field label="Gaya Visual">
          <select aria-label="Style default koleksi" className={inputCls} value={style} onChange={(e) => setStyle(e.target.value as IconStyle)}>
            <option value="stroke">Stroke</option>
            <option value="fill">Fill</option>
            <option value="multicolor">Multicolor</option>
          </select>
        </Field>
        <div>
          <p className="mb-1.5 text-sm font-medium">Ketebalan Stroke Default</p>
          <div className="seg" role="group" aria-label="Ketebalan stroke default koleksi">
            {strokeOptions.map((w) => (
              <button key={w} type="button" aria-pressed={strokeWidth === w} onClick={() => setStrokeWidth(w)}>
                {w.toFixed(1)}px
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-sm font-medium">Padding</p>
          <div className="seg" role="group" aria-label="Padding minimum koleksi">
            {padOptions.map((pad) => (
              <button key={pad} type="button" aria-pressed={padding === pad} onClick={() => setPadding(pad)}>
                {pad} unit
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-sm font-medium">Presisi Koordinat</p>
          <div className="seg" role="group" aria-label="Presisi koordinat koleksi">
            {[1, 2, 3].map((d) => (
              <button key={d} type="button" aria-pressed={precision === d} onClick={() => setPrecision(d)}>
                {d} desimal
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="mb-1.5 flex items-baseline justify-between gap-2">
            <label htmlFor="collection-budget" className="text-sm font-medium">Budget Byte Maksimal per SVG</label>
            <span className="mono text-[13px] text-[var(--dim)]">
              {budgetBytes.toLocaleString("id-ID")} bytes / {(budgetBytes / 1024).toFixed(budgetBytes % 1024 === 0 ? 0 : 1)} KB
            </span>
          </div>
          <input
            {...FIELDS.saveCollection.budgetBytes}
            id="collection-budget"
            aria-label="Budget byte per ikon"
            type="number"
            step="128"
            className={`${inputCls} mono`}
            value={budgetBytes}
            onChange={(e) => setBudgetBytes(Number(e.target.value))}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Linecap">
            <select aria-label="Linecap" className={inputCls} value={linecap} onChange={(e) => setLinecap(e.target.value)}>
              <option value="round">round</option><option value="butt">butt</option><option value="square">square</option>
            </select>
          </Field>
          <Field label="Linejoin">
            <select aria-label="Linejoin" className={inputCls} value={linejoin} onChange={(e) => setLinejoin(e.target.value)}>
              <option value="round">round</option><option value="miter">miter</option><option value="bevel">bevel</option>
            </select>
          </Field>
        </div>
      </div>

      {error && <p role="alert" className="mt-4 text-sm font-medium text-[var(--err)]">{error}</p>}
      <button type="submit" className={`${primaryCls} mt-6 w-full`} disabled={save.isPending}>
        {save.isPending ? "Menyimpan…" : "Simpan Konfigurasi"}
      </button>
      {!initial && (
        <button type="button" className={`${btnCls} mt-2 w-full`} onClick={close}>Batal</button>
      )}
      {actions}
    </form>
  );
}

// ---------- Inspektor ikon (panel kanan tetap, layar Library Stitch) ----------

function IconInspector({
  data, icon, invalidate, notify, askConfirm,
}: {
  data: StudioState;
  icon: IconRecord;
  invalidate: () => void;
  notify: (m: string) => void;
  askConfirm: (c: ConfirmState) => void;
}) {
  const [tab, setTab] = useState<"properti" | "riwayat">("properti");
  const collection = data.collections.find((c) => c.id === icon.collectionId);
  const versions = data.versions.filter((v) => v.iconId === icon.id);
  const svgCode = serializeSvg(icon, { strokeWidth: collection?.strokeWidth ?? 2 });
  const themeReport = contrastReport(icon);
  const [previewColor, setPreviewColor] = useState("currentColor");
  const [source, setSource] = useState(svgCode);
  const [autofixOnSave, setAutofixOnSave] = useState(true);
  const [sourceMessage, setSourceMessage] = useState("");

  const act = useMutation({
    mutationFn: async (kind: string) => {
      if (kind === "autofix") return api.autofixIcon({ id: icon.id });
      if (kind === "delete") return api.deleteIcon({ id: icon.id, permanent: false });
      if (kind === "permanent") return api.deleteIcon({ id: icon.id, permanent: true });
      if (kind === "restore") return api.restoreIcon({ id: icon.id });
      return { ok: false, message: "Aksi tidak dikenal." };
    },
    onSuccess: (res) => {
      notify(res.message);
      invalidate();
    },
    onError: (e) => notify(`Gagal: ${String(e)}`),
  });
  const transform = useMutation({
    mutationFn: (args: { op: "recolor" | "strokeWidth" | "flipH" | "flipV" | "rotate90" | "padScale"; value?: number }) =>
      api.transformIcon({ id: icon.id, op: args.op, value: args.value }),
    onSuccess: (res) => { notify(res.message); invalidate(); },
    onError: (e) => notify(`Transformasi gagal: ${String(e)}`),
  });
  const saveSource = useMutation({
    mutationFn: () => api.updateIconSource({ id: icon.id, svg: source, autofix: autofixOnSave }),
    onSuccess: (res) => {
      setSourceMessage(
        res.ok
          ? `${res.message}${res.removed.length ? ` Dibuang sanitizer: ${res.removed.join(", ")}.` : ""}`
          : res.message,
      );
      if (res.ok) { notify(res.message); invalidate(); }
    },
    onError: (e) => setSourceMessage(String(e)),
  });
  const sourcePreview = useMemo(
    () => ingestSvg(source, {
      precision: collection?.precision ?? 3,
      defaultStyle: collection?.style ?? "stroke",
    }),
    [source, collection],
  );

  const swatches = ["#131b2e", "#1d4ed8", "#a73400", "#434655"];
  const strokeOptions = [1.5, 2, 2.5];
  const padOptions = [0, 1, 2];

  return (
    <aside
      aria-label={`Inspektor ikon ${icon.name}`}
      className="min-w-0 border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto xl:border-l"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mono min-w-0 truncate text-xl font-semibold" title={icon.name}>{icon.name}</h2>
        {icon.lint.length > 0 ? (
          <Badge tone={icon.lintStatus === "error" ? "err" : "warn"}>({icon.lint[0]?.id})</Badge>
        ) : (
          <Badge tone="ok">Lolos</Badge>
        )}
        {icon.status === "draft" && <Badge tone="warn">draf AI</Badge>}
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Inspektor Anatomi &amp; Token SVG · {collection?.name ?? "—"} · revisi {icon.revision}
      </p>

      <div className="mt-5 flex flex-wrap gap-x-4 gap-y-1 border-b border-[var(--border)]" role="tablist" aria-label="Tab inspektor ikon">
        {([
          ["properti", "Properti & Transformasi"],
          ["riwayat", "Riwayat Versi"],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`-mb-px min-w-0 whitespace-normal border-b-2 pb-2.5 text-left text-sm ${
              tab === id
                ? "border-[var(--accent)] font-semibold text-[var(--accent)]"
                : "border-transparent font-medium text-[var(--text)] hover:text-[var(--accent)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "riwayat" ? (
        <div className="mt-5 space-y-2">
          {versions.length === 0 ? (
            <p className="text-sm text-[var(--dim)]">Belum ada riwayat versi tercatat.</p>
          ) : (
            versions.map((v) => (
              <div key={v.id} className="flex items-center gap-3 rounded-lg border border-[var(--border)] p-3 text-sm">
                <span className="checker flex h-11 w-11 shrink-0 items-center justify-center rounded border border-[var(--border)]">
                  <IconView icon={v.core} size={24} />
                </span>
                <div className="min-w-0">
                  <p className="font-semibold">Revisi {v.revision} — {v.label}</p>
                  <p className="text-xs text-[var(--dim)]">
                    {new Date(v.createdAt).toLocaleString("id-ID")} · {v.lint.length} temuan lint saat itu
                  </p>
                </div>
              </div>
            ))
          )}
          {icon.sourceAssetId && (
            <p className="text-sm text-[var(--dim)]">
              Lineage: turunan (vectorize) dari gambar{" "}
              {data.images.find((i) => i.id === icon.sourceAssetId)?.name ?? icon.sourceAssetId}.
            </p>
          )}
          <div className="rounded-lg bg-[var(--surface2)] p-4 text-sm">
            <h3 className="font-bold">Pemakaian</h3>
            <p className="mt-1 text-[var(--dim)]">
              Paket dari koleksi ini:{" "}
              {data.packages.filter((p) => p.collectionId === icon.collectionId && p.kind !== "images")
                .map((p) => `${p.scope ? `@${p.scope}/` : ""}${p.name}`)
                .join(", ") || "belum ada"}
              . Rilis yang memuat ikon ini:{" "}
              {data.releases.filter((r) => icon.id in r.snapshot)
                .map((r) => `v${r.version}`)
                .join(", ") || "belum ada"}.
            </p>
          </div>
        </div>
      ) : (
        <div className="mt-5 space-y-5">
          <div className="grid-paper relative flex h-60 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface2)]">
            <span className="mono absolute left-3 top-3 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-xs">
              {collection?.grid ?? 24}x{collection?.grid ?? 24} viewBox
            </span>
            <span style={{ color: previewColor === "currentColor" ? undefined : previewColor }}>
              <IconView
                icon={icon}
                size={112}
                color={previewColor}
                strokeWidth={collection?.strokeWidth ?? 2}
              />
            </span>
            <span className="mono absolute bottom-3 right-3 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-xs">
              pad: {collection?.padding ?? 1} unit
            </span>
          </div>

          <div className="grid grid-cols-2 gap-4 rounded-lg border border-[var(--border)] bg-[var(--surface2)] p-4">
            <div className="min-w-0">
              <p className="text-[13px] text-[var(--dim)]">Nama Token</p>
              <p className="mono truncate text-sm font-medium" title={icon.name}>{icon.name}</p>
            </div>
            <div className="min-w-0">
              <p className="text-[13px] text-[var(--dim)]">Alias Lama</p>
              <p className="mono truncate text-sm font-medium" title={icon.metadata.aliases.join(", ")}>
                {icon.metadata.aliases.join(", ") || "—"}
              </p>
            </div>
          </div>

          <section aria-label="Tema light dark ikon" className="rounded-lg border border-[var(--border)] p-4">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="mr-auto text-xs font-bold uppercase tracking-[0.08em]">Tema Light/Dark</h3>
              <Badge tone={themeReport.warnings.length ? "warn" : "ok"}>
                {themeReport.mode === "tokens" ? `token --icon-c1…c${themeReport.tokens.length}` : "currentColor"}
              </Badge>
            </div>
            {themeReport.mode !== "tokens" ? (
              <p className="mt-3 text-sm text-[var(--dim)]">
                Ikon ini berbasis <span className="mono">currentColor</span>: warnanya mengikuti warna
                teks/tema di tempat ikon dipakai, jadi otomatis terbaca di mode terang maupun gelap.
              </p>
            ) : (
              <>
                <ul className="mt-3 space-y-2">
                  {themeReport.tokens.map((t) => (
                    <li key={t.name} className="flex items-center gap-2.5 text-[13px]">
                      <span className="flex shrink-0 overflow-hidden rounded border border-[var(--border)]" aria-hidden="true">
                        <span className="h-6 w-6" style={{ background: t.light }} />
                        <span className="h-6 w-6" style={{ background: t.dark }} />
                      </span>
                      <span className="min-w-0">
                        <span className="mono font-medium">{t.name}</span>{" "}
                        <span className="mono text-[var(--dim)]">
                          {t.source}
                          {t.adaptedLight ? ` → terang ${t.light}` : ""}
                          {t.adaptedDark ? ` → gelap ${t.dark}` : ""}
                        </span>
                        <span className="block text-xs text-[var(--dim)]">
                          kontras terang {t.lightContrast.toFixed(2)}:1 · gelap {t.darkContrast.toFixed(2)}:1
                          {t.alpha < 0.999 ? ` · alpha ${t.alpha.toFixed(2)}` : ""}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs text-[var(--dim)]">
                  Nilai gelap diterangkan dan nilai nyaris-putih digelapkan seperlunya agar tidak tenggelam;
                  token bisa ditimpa lewat CSS variable. Unduh SVG menyertakan token ini; editor kode di bawah
                  menampilkan source kanonik literal.
                </p>
              </>
            )}
            {themeReport.warnings.length > 0 && (
              <ul className="mt-3 space-y-2">
                {themeReport.warnings.map((w) => (
                  <li key={w} className="rounded border border-[var(--border)] bg-[var(--warn-bg)] p-3 text-sm text-[var(--warn)]">
                    <Badge tone="warn">L015 · kontras</Badge> {w}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Transformasi ringan" className="rounded-lg border border-[var(--border)] p-4">
            <h3 className="text-xs font-bold uppercase tracking-[0.08em]">Transformasi Ringan</h3>
            <div className="mt-4 space-y-4 text-[15px]">
              <div className="flex flex-wrap items-center gap-3">
                <span className="mr-auto">Recolor Swatch</span>
                <span className="flex items-center gap-2" role="group" aria-label="Warna pratinjau ikon">
                  {swatches.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Pratinjau warna ${c}`}
                      aria-pressed={previewColor === c}
                      onClick={() => setPreviewColor(c)}
                      className={`h-7 w-7 rounded-full border-2 ${previewColor === c ? "border-[var(--accent)] ring-2 ring-[var(--accent-soft)]" : "border-[var(--border)]"}`}
                      style={{ background: c }}
                    />
                  ))}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="mr-auto">Ketebalan Stroke</span>
                <span className="seg w-44" role="group" aria-label="Ketebalan stroke ikon">
                  {strokeOptions.map((w) => (
                    <button
                      key={w}
                      type="button"
                      aria-pressed={(collection?.strokeWidth ?? 2) === w}
                      disabled={transform.isPending}
                      onClick={() => transform.mutate({ op: "strokeWidth", value: w })}
                    >
                      {w.toFixed(1)}
                    </button>
                  ))}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="mr-auto">Flip &amp; Rotate</span>
                <span className="flex gap-2">
                  <button type="button" className={btnCls} aria-label="Flip horizontal" title="Flip horizontal"
                    disabled={transform.isPending} onClick={() => transform.mutate({ op: "flipH" })}>
                    <NavGlyph d="M12 4v16M8 8 4 12l4 4M16 8l4 4-4 4" />
                  </button>
                  <button type="button" className={btnCls} aria-label="Flip vertikal" title="Flip vertikal"
                    disabled={transform.isPending} onClick={() => transform.mutate({ op: "flipV" })}>
                    <NavGlyph d="M4 12h16M8 8l4-4 4 4M8 16l4 4 4-4" />
                  </button>
                  <button type="button" className={btnCls} aria-label="Rotate 90 derajat" title="Rotate 90°"
                    disabled={transform.isPending} onClick={() => transform.mutate({ op: "rotate90" })}>
                    <NavGlyph d="M20 12a8 8 0 1 1-2.3-5.6M20 3v4h-4" />
                  </button>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="mr-auto">Padding</span>
                <span className="seg w-44" role="group" aria-label="Padding ikon dalam unit grid">
                  {padOptions.map((pad) => (
                    <button
                      key={pad}
                      type="button"
                      aria-pressed={(collection?.padding ?? 1) === pad}
                      disabled={transform.isPending}
                      onClick={() => transform.mutate({ op: "padScale", value: pad })}
                    >
                      {pad} unit
                    </button>
                  ))}
                </span>
              </div>
              <button
                type="button"
                className="text-sm font-medium text-[var(--accent)] hover:underline"
                disabled={transform.isPending}
                onClick={() => transform.mutate({ op: "recolor" })}
              >
                Recolor semua warna → currentColor
              </button>
            </div>
          </section>

          <button
            type="button"
            className={`${primaryCls} w-full`}
            disabled={act.isPending}
            onClick={() => act.mutate("autofix")}
          >
            <NavGlyph d="M12 4l1.8 4.6L18 10l-4.2 1.4L12 16l-1.8-4.6L6 10l4.2-1.4z" />
            Auto-fix Lint (L001-L015)
          </button>

          <section aria-label="Editor kode SVG" className="overflow-hidden rounded-lg border border-[var(--border)]">
            <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2.5">
              <h3 className="mr-auto text-xs font-bold uppercase tracking-[0.08em]">Editor Kode SVG</h3>
              <button
                type="button"
                className={btnCls}
                onClick={async () => notify((await copyText(source)) ? "Kode SVG disalin." : "Gagal menyalin.")}
              >
                Salin SVG
              </button>
            </div>
            <textarea
              {...FIELDS.updateIconSource.svg}
              aria-label="Kode SVG ikon"
              className="mono min-h-44 w-full bg-[var(--surface2)] p-4 text-[13px] leading-relaxed text-[var(--text)]"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              spellCheck={false}
            />
            <div className="space-y-3 border-t border-[var(--border)] px-4 py-3">
              <div className="flex items-center gap-3">
                <span className="checker flex h-14 w-14 shrink-0 items-center justify-center rounded border border-[var(--border)]">
                  {sourcePreview.ok ? (
                    <IconView
                      icon={{ name: icon.name, style: sourcePreview.suggestedStyle, viewBox: sourcePreview.viewBox, node: sourcePreview.node }}
                      size={36}
                    />
                  ) : (
                    <span className="text-xs font-bold text-[var(--err)]">error</span>
                  )}
                </span>
                <p className="text-xs text-[var(--dim)]">
                  Pratinjau langsung melewati sanitizer allowlist yang sama dengan impor; dirender dari IconNode hasil sanitasi.
                  {sourcePreview.removed.length > 0 ? ` Dibuang sanitizer: ${sourcePreview.removed.join(", ")}.` : ""}
                  {!sourcePreview.ok ? ` ${sourcePreview.errors.join(" ")}` : ""}
                </p>
              </div>
              <label className="flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" checked={autofixOnSave} onChange={(e) => setAutofixOnSave(e.target.checked)} className="h-5 w-5" />
                Terapkan auto-fix aman saat simpan
              </label>
              {sourceMessage && <p role="status" className="text-sm">{sourceMessage}</p>}
              <button
                type="button"
                className={primaryCls}
                disabled={!sourcePreview.ok || saveSource.isPending || source === svgCode}
                onClick={() => saveSource.mutate()}
              >
                {saveSource.isPending ? "Menyimpan…" : "Simpan source (versi baru)"}
              </button>
            </div>
          </section>

          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnCls}
              onClick={() => download(
                `${icon.name}.svg`,
                `${serializeSvg(icon, { strokeWidth: collection?.strokeWidth ?? 2, theme: "auto" })}\n`,
                "image/svg+xml",
              )}>
              Unduh SVG
            </button>
            <button type="button" className={btnCls} onClick={() => downloadPng(icon, 256)}>
              Unduh PNG 256
            </button>
            {icon.deletedAt ? (
              <>
                <button type="button" className={primaryCls} disabled={act.isPending} onClick={() => act.mutate("restore")}>
                  Restore dari trash
                </button>
                <button
                  type="button" className={btnCls} disabled={act.isPending}
                  onClick={() => askConfirm({
                    title: `Hapus permanen "${icon.name}"?`,
                    body: "Ikon dan riwayat versinya dihapus permanen. Rilis lama tetap menyimpan snapshot-nya.",
                    confirmLabel: "Hapus permanen",
                    onConfirm: () => act.mutate("permanent"),
                  })}
                >
                  Hapus permanen
                </button>
              </>
            ) : (
              <button
                type="button" className={btnCls} disabled={act.isPending}
                onClick={() => askConfirm({
                  title: `Hapus "${icon.name}"?`,
                  body: "Ikon dipindah ke trash dan bisa di-restore. Rilis berikutnya akan menandainya removed.",
                  confirmLabel: "Pindah ke trash",
                  onConfirm: () => act.mutate("delete"),
                })}
              >
                Hapus (trash)
              </button>
            )}
          </div>

          <details className="rounded-lg border border-[var(--border)] px-4 py-3">
            <summary className="cursor-pointer text-sm font-semibold">
              Temuan lint ({icon.lint.length}) · lisensi {icon.metadata.license || "unknown"}
            </summary>
            <div className="mt-3 space-y-2 text-sm">
              {icon.lint.length === 0 ? (
                <p><Badge tone="ok">Bersih</Badge> Tidak ada temuan lint L001–L015.</p>
              ) : (
                <ul className="space-y-2">
                  {icon.lint.map((issue, idx) => (
                    <li key={`${issue.id}-${idx}`} className="rounded border border-[var(--border)] p-3">
                      <Badge tone={issue.severity === "error" ? "err" : "warn"}>
                        {issue.id} · {issue.severity === "error" ? "error" : "peringatan"}
                      </Badge>{" "}
                      {issue.message}
                      {issue.autofix && <span className="text-[var(--dim)]"> (auto-fix tersedia)</span>}
                    </li>
                  ))}
                </ul>
              )}
              <dl className="grid grid-cols-2 gap-2">
                <div><dt className="text-[var(--dim)]">Sumber</dt><dd className="font-medium">{icon.metadata.source || "—"}</dd></div>
                <div><dt className="text-[var(--dim)]">Penulis</dt><dd className="font-medium">{icon.metadata.author || "—"}</dd></div>
                <div><dt className="text-[var(--dim)]">Tag</dt><dd className="font-medium">{icon.metadata.tags.join(", ") || "—"}</dd></div>
                <div><dt className="text-[var(--dim)]">Hash</dt><dd className="mono break-all text-xs">{icon.canonicalHash.slice(0, 16)}…</dd></div>
              </dl>
              <div className="flex flex-wrap items-end gap-4 rounded border border-[var(--border)] p-3">
                {[16, 24, 32, 48].map((s) => (
                  <span key={s} className="flex flex-col items-center gap-1 text-[11px] text-[var(--dim)]">
                    <IconView icon={icon} size={s} strokeWidth={collection?.strokeWidth ?? 2} />
                    {s}px
                  </span>
                ))}
              </div>
            </div>
          </details>

          <details className="rounded-lg border border-[var(--border)] px-4 py-3">
            <summary className="cursor-pointer text-sm font-semibold">Edit metadata &amp; IconNode</summary>
            <div className="mt-4 space-y-4">
              <MetadataForm data={data} icon={icon} invalidate={invalidate} notify={notify} />
              <div>
                <h3 className="text-sm font-bold">IconNode (read-only)</h3>
                <pre className="mono mt-2 max-h-64 overflow-auto rounded bg-[var(--surface2)] p-3 text-xs leading-relaxed">
                  {JSON.stringify({
                    schemaVersion: 1, name: icon.name, style: icon.style,
                    viewBox: icon.viewBox, node: icon.node, metadata: icon.metadata,
                    canonicalHash: icon.canonicalHash,
                  }, null, 2)}
                </pre>
              </div>
            </div>
          </details>
        </div>
      )}
    </aside>
  );
}

function MetadataForm({
  data, icon, invalidate, notify,
}: {
  data: StudioState;
  icon: IconRecord;
  invalidate: () => void;
  notify: (m: string) => void;
}) {
  const [name, setName] = useState(icon.name);
  const [style, setStyle] = useState<IconStyle>(icon.style);
  const [collectionId, setCollectionId] = useState(icon.collectionId);
  const [tags, setTags] = useState(icon.metadata.tags.join(", "));
  const [categories, setCategories] = useState(icon.metadata.categories.join(", "));
  const [aliases, setAliases] = useState(icon.metadata.aliases.join(", "));
  const [license, setLicense] = useState(icon.metadata.license);
  const [source, setSource] = useState(icon.metadata.source);
  const [author, setAuthor] = useState(icon.metadata.author);
  const [deprecated, setDeprecated] = useState(icon.metadata.deprecated ?? "");
  const [error, setError] = useState("");
  const split = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

  const save = useMutation({
    mutationFn: () =>
      api.updateIconMetadata({
        id: icon.id, name: name.trim(), style, collectionId,
        tags: split(tags), categories: split(categories), aliases: split(aliases),
        license, source, author, deprecated,
      }),
    onSuccess: (res) => {
      if (!res.ok) { setError(res.message); return; }
      notify(res.message);
      invalidate();
    },
    onError: (e) => setError(String(e)),
  });

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) { setError("Nama ikon wajib diisi."); return; }
        save.mutate();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nama (kebab-case; rename menambah alias lama)">
          <input {...FIELDS.updateIconMetadata.name} className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Gaya">
          <select aria-label="Gaya ikon" className={inputCls} value={style} onChange={(e) => setStyle(e.target.value as IconStyle)}>
            <option value="stroke">stroke</option>
            <option value="fill">fill</option>
            <option value="multicolor">multicolor</option>
          </select>
        </Field>
        <Field label="Koleksi">
          <select aria-label="Koleksi ikon" className={inputCls} value={collectionId} onChange={(e) => setCollectionId(e.target.value)}>
            {data.collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Lisensi (unknown memblokir rilis)">
          <input {...FIELDS.updateIconMetadata.license} className={inputCls} value={license} onChange={(e) => setLicense(e.target.value)} placeholder="MIT" />
        </Field>
        <Field label="Sumber">
          <input {...FIELDS.updateIconMetadata.source} className={inputCls} value={source} onChange={(e) => setSource(e.target.value)} placeholder="manual / nama library / URL asal" />
        </Field>
        <Field label="Penulis">
          <input {...FIELDS.updateIconMetadata.author} className={inputCls} value={author} onChange={(e) => setAuthor(e.target.value)} />
        </Field>
        <Field label="Tag (pisah koma)">
          <input className={inputCls} value={tags} onChange={(e) => setTags(e.target.value)} />
        </Field>
        <Field label="Kategori (pisah koma)">
          <input className={inputCls} value={categories} onChange={(e) => setCategories(e.target.value)} />
        </Field>
        <Field label="Alias (pisah koma, kebab-case)">
          <input className={inputCls} value={aliases} onChange={(e) => setAliases(e.target.value)} />
        </Field>
        <Field label="Deprecated (kosong = aktif)">
          <input {...FIELDS.updateIconMetadata.deprecated} className={inputCls} value={deprecated} onChange={(e) => setDeprecated(e.target.value)} placeholder="mis. gunakan arrow-left" />
        </Field>
      </div>
      {error && <p role="alert" className="text-sm font-medium text-[var(--err)]">{error}</p>}
      <button type="submit" className={primaryCls} disabled={save.isPending}>
        {save.isPending ? "Menyimpan…" : "Simpan metadata (versi baru)"}
      </button>
    </form>
  );
}

// ---------- Impor ----------

interface StagedItem {
  key: string;
  name: string;
  svg: string;
  origin: string;
}

interface ImportReportRow {
  name: string;
  status: "ok" | "warning" | "error";
  messages: string[];
  removed: string[];
  lint: { id: string; severity: string; message: string }[];
}

function ImportView({
  data, invalidate, notify, go,
}: {
  data: StudioState;
  invalidate: () => void;
  notify: (m: string) => void;
  go: Go;
}) {
  const [mode, setMode] = useState<"ikon" | "gambar" | "ilustrasi">("ikon");
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3 border-b border-[var(--border)] pb-5">
        <span className="mr-auto">
          <p className="eyebrow">Workspace Generatif &amp; Validasi</p>
          <h1 className="page-title mt-1.5">AI Studio &amp; Impor</h1>
        </span>
        <div className="flex rounded-lg border border-[var(--border)] bg-[var(--surface2)] p-1" role="tablist" aria-label="Mode workspace generatif">
          <button type="button" role="tab" aria-selected="false" className="rounded px-4 py-2 text-[15px] font-medium hover:text-[var(--accent)]" onClick={() => go("ai")}>
            AI Studio
          </button>
          <button type="button" role="tab" aria-selected="true" className="rounded border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-[15px] font-semibold text-[var(--accent)]">
            Impor SVG / Sheet
          </button>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Jenis impor">
        {([
          ["ikon", "Ikon SVG"],
          ["gambar", "Gambar (PNG/JPG/WebP/AVIF)"],
          ["ilustrasi", "Ilustrasi SVG"],
        ] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={mode === id}
            onClick={() => setMode(id)}
            className="chip" aria-pressed={mode === id}>
            {label}
          </button>
        ))}
      </div>
      {mode === "ikon" && <IconImportView data={data} invalidate={invalidate} notify={notify} go={go} />}
      {mode === "gambar" && <ImageImport invalidate={invalidate} notify={notify} />}
      {mode === "ilustrasi" && <IllustrationImport invalidate={invalidate} notify={notify} />}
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
    </div>
  );
}

function IconImportView({
  data, invalidate, notify, go,
}: {
  data: StudioState;
  invalidate: () => void;
  notify: (m: string) => void;
  go: Go;
}) {
  const [collectionId, setCollectionId] = useState(data.collections[0]?.id ?? "");
  const [license, setLicense] = useState("unknown");
  const [source, setSource] = useState("");
  const [author, setAuthor] = useState("");
  const [tags, setTags] = useState("");
  const [categories, setCategories] = useState("");
  const [styleChoice, setStyleChoice] = useState<"" | IconStyle>("");
  const [autofix, setAutofix] = useState(true);
  const [staged, setStaged] = useState<StagedItem[]>([]);
  const [pasteName, setPasteName] = useState("");
  const [pasteCode, setPasteCode] = useState("");
  const [report, setReport] = useState<ImportReportRow[] | null>(null);
  const [error, setError] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const collection = data.collections.find((c) => c.id === collectionId) ?? data.collections[0];

  const addFiles = async (files: File[]) => {
    setError("");
    const next: StagedItem[] = [];
    const notes: string[] = [];
    for (const file of files) {
      if (/\.zip$/i.test(file.name)) {
        try {
          const { entries, skipped } = await readZipSvgs(await file.arrayBuffer(), {
            maxFiles: 500, maxTotalBytes: 20 * 1024 * 1024, maxFileBytes: 256 * 1024,
          });
          for (const entry of entries) {
            next.push({
              key: `${file.name}:${entry.name}:${Math.random()}`,
              name: normalizeKebab(entry.name), svg: entry.text, origin: `zip ${file.name}`,
            });
          }
          if (skipped.length) notes.push(`Dilewati dari ${file.name}: ${skipped.slice(0, 8).join("; ")}`);
          if (!entries.length) notes.push(`${file.name}: tidak ada .svg yang bisa diimpor.`);
        } catch (e) {
          notes.push(`${file.name}: ${e instanceof Error ? e.message : String(e)}`);
        }
      } else if (/\.svg$/i.test(file.name)) {
        if (file.size > 256 * 1024) {
          notes.push(`${file.name}: melebihi 256 KB, dilewati.`);
          continue;
        }
        next.push({
          key: `${file.name}:${Math.random()}`,
          name: normalizeKebab(file.name), svg: await file.text(), origin: "file",
        });
      } else {
        notes.push(`${file.name}: bukan .svg/.zip, dilewati.`);
      }
    }
    if (next.length) setStaged((prev) => [...prev, ...next].slice(0, 200));
    if (notes.length) setError(notes.join(" "));
    if (next.length) notify(`${next.length} SVG siap ditinjau sebelum impor.`);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    void addFiles(Array.from(e.dataTransfer.files));
  };

  const split = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

  const runImport = useMutation({
    mutationFn: () =>
      api.importIcons({
        collectionId: collection?.id ?? "",
        autofix,
        items: staged.map((s) => ({
          name: s.name, svg: s.svg,
          style: styleChoice || undefined,
          tags: split(tags), categories: split(categories), aliases: [],
          license, source, author,
        })),
      }),
    onSuccess: (res) => {
      setReport(res.report as unknown as ImportReportRow[]);
      notify(res.message);
      invalidate();
      if (res.ok) setStaged([]);
    },
    onError: (e) => setError(`Impor gagal: ${String(e)}`),
  });

  return (
    <div className="space-y-4">
      <h2 className="section-title">Impor ikon SVG</h2>
      <p className="max-w-3xl text-sm text-[var(--dim)]">
        Pipeline per ikon: validasi ukuran/jumlah → sanitasi allowlist (script, event handler, foreignObject,
        referensi eksternal, dan elemen/atribut tak dikenal dibuang &amp; dilaporkan) → normalisasi → IconNode →
        klasifikasi gaya → lint L001–L015 → simpan dengan laporan. SVG mentah tidak pernah dirender langsung.
        Ikon multicolor otomatis mendapat token tema light/dark (--icon-cN) dan cek kontras L015,
        tanpa langkah manual; ikon stroke/fill mengikuti currentColor.
      </p>

      <div
        role="button"
        tabIndex={0}
        aria-label="Dropzone impor SVG atau ZIP"
        onClick={() => fileRef.current?.click()}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") fileRef.current?.click(); }}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className={`rounded-lg border-2 border-dashed p-8 text-center ${
          dragOver ? "border-[var(--accent)] bg-[var(--surface2)]" : "border-[var(--border)] bg-[var(--surface)]"
        }`}
      >
        <p className="font-bold">Tarik &amp; letakkan file .svg (banyak sekaligus) atau .zip berisi .svg</p>
        <p className="mt-1 text-sm text-[var(--dim)]">
          atau klik untuk memilih file. Batas: 256 KB per SVG, maks 200 ikon per impor; ZIP maks 500 file /
          20 MB terdekompresi, path traversal ditolak.
        </p>
        <input
          ref={fileRef}
          type="file"
          accept=".svg,.zip,image/svg+xml,application/zip"
          multiple
          className="hidden"
          aria-label="Pilih file SVG atau ZIP"
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            void addFiles(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-label="Tempel kode SVG" className="panel">
          <h2 className="section-title">Tempel kode SVG</h2>
          <div className="mt-3 space-y-3">
            <Field label="Nama ikon (kebab-case)">
              <input className={inputCls} value={pasteName}
                onChange={(e) => setPasteName(e.target.value)} placeholder="mis. arrow-right" />
            </Field>
            <Field label="Kode SVG">
              <textarea aria-label="Tempel kode SVG" className="mono min-h-36 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-xs"
                value={pasteCode} onChange={(e) => setPasteCode(e.target.value)} spellCheck={false}
                placeholder={'<svg viewBox="0 0 24 24">…</svg>'} />
            </Field>
            <button
              type="button" className={btnCls}
              disabled={!pasteCode.trim()}
              onClick={() => {
                const name = normalizeKebab(pasteName) || `ikon-${staged.length + 1}`;
                setStaged((prev) => [...prev, { key: `paste:${Math.random()}`, name, svg: pasteCode, origin: "tempel kode" }]);
                setPasteCode("");
                setPasteName("");
              }}
            >
              Tambahkan ke daftar tinjau
            </button>
          </div>
        </section>

        <section aria-label="Metadata impor" className="panel">
          <h2 className="section-title">Metadata untuk impor ini</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Koleksi tujuan">
              <select aria-label="Koleksi tujuan impor" className={inputCls} value={collection?.id ?? ""}
                onChange={(e) => setCollectionId(e.target.value)}>
                {data.collections.map((c) => <option key={c.id} value={c.id}>{c.name} (grid {c.grid})</option>)}
              </select>
            </Field>
            <Field label="Gaya">
              <select aria-label="Gaya ikon impor" className={inputCls} value={styleChoice}
                onChange={(e) => setStyleChoice(e.target.value as "" | IconStyle)}>
                <option value="">Otomatis (saran klasifikasi)</option>
                <option value="stroke">stroke</option>
                <option value="fill">fill</option>
                <option value="multicolor">multicolor</option>
              </select>
            </Field>
            <Field label="Lisensi">
              <input {...FIELDS.importIcons.items.license} className={inputCls} value={license} onChange={(e) => setLicense(e.target.value)} />
            </Field>
            <Field label="Sumber">
              <input {...FIELDS.importIcons.items.source} className={inputCls} value={source} onChange={(e) => setSource(e.target.value)}
                placeholder="mis. manual / nama library" />
            </Field>
            <Field label="Penulis">
              <input {...FIELDS.importIcons.items.author} className={inputCls} value={author} onChange={(e) => setAuthor(e.target.value)} />
            </Field>
            <Field label="Tag (pisah koma)">
              <input className={inputCls} value={tags} onChange={(e) => setTags(e.target.value)} />
            </Field>
            <Field label="Kategori (pisah koma)">
              <input className={inputCls} value={categories} onChange={(e) => setCategories(e.target.value)} />
            </Field>
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={autofix} onChange={(e) => setAutofix(e.target.checked)} className="h-5 w-5" />
            Terapkan auto-fix aman (L001/L003/L005/L007/L008/L011)
          </label>
          <p className="mt-2 text-xs text-[var(--dim)]">
            Lisensi default "unknown" memblokir license gate rilis sampai diisi — itu disengaja.
          </p>
        </section>
      </div>

      {error && <p role="alert" className="rounded-lg bg-[var(--warn-bg)] px-3 py-2 text-sm font-medium text-[var(--warn)]">{error}</p>}

      {staged.length > 0 && (
        <section aria-label="Daftar tinjau impor" className="panel">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto font-bold">Tinjau sebelum impor ({staged.length})</h2>
            <button type="button" className={btnCls} onClick={() => setStaged([])}>Kosongkan</button>
            <button
              type="button" className={primaryCls}
              disabled={runImport.isPending || !collection}
              onClick={() => runImport.mutate()}
            >
              {runImport.isPending ? "Mengimpor…" : `Impor ${staged.length} ikon ke ${collection?.name ?? ""}`}
            </button>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {staged.map((item) => {
              const preview = ingestSvg(item.svg, {
                precision: collection?.precision ?? 3,
                defaultStyle: collection?.style ?? "stroke",
                styleHint: styleChoice || undefined,
              });
              return (
                <div key={item.key} className="rounded-lg border border-[var(--border)] p-3">
                  <div className="flex items-center gap-3">
                    <span className="checker flex h-14 w-14 shrink-0 items-center justify-center rounded-md border border-[var(--border)]">
                      {preview.ok ? (
                        <IconView icon={{ name: item.name, style: preview.suggestedStyle, viewBox: preview.viewBox, node: preview.node }} size={32} />
                      ) : (
                        <span className="text-xs font-bold text-[var(--err)]">error</span>
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <input
                        aria-label={`Nama ikon ${item.name}`}
                        className="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm font-medium"
                        value={item.name}
                        onChange={(e) =>
                          setStaged((prev) => prev.map((s) => (s.key === item.key ? { ...s, name: e.target.value } : s)))
                        }
                      />
                      <p className="mt-1 text-xs text-[var(--dim)]">
                        {item.origin} · gaya saran: {preview.suggestedStyle}
                      </p>
                    </div>
                    <button type="button" className={btnCls} aria-label={`Hapus ${item.name} dari daftar`}
                      onClick={() => setStaged((prev) => prev.filter((s) => s.key !== item.key))}>
                      Hapus
                    </button>
                  </div>
                  {!preview.ok && <p className="mt-2 text-xs font-medium text-[var(--err)]">{preview.errors.join(" ")}</p>}
                  {preview.removed.length > 0 && (
                    <p className="mt-2 text-xs"><Badge tone="warn">dibuang sanitizer</Badge> {preview.removed.join(", ")}</p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {report && (
        <section aria-label="Laporan hasil impor" className="panel">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto font-bold">Laporan impor</h2>
            <Badge tone="ok">{report.filter((r) => r.status === "ok").length} lolos</Badge>
            <Badge tone="warn">{report.filter((r) => r.status === "warning").length} peringatan</Badge>
            <Badge tone="err">{report.filter((r) => r.status === "error").length} error</Badge>
            <button type="button" className={btnCls} onClick={() => go("library")}>Buka Library</button>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] text-xs text-[var(--dim)]">
                  <th className="py-2 pr-3">Ikon</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Alasan / lint</th>
                  <th className="py-2">Dibuang sanitizer</th>
                </tr>
              </thead>
              <tbody>
                {report.map((row, idx) => (
                  <tr key={`${row.name}-${idx}`} className="border-b border-[var(--border)] align-top">
                    <td className="py-2 pr-3 font-medium">{row.name}</td>
                    <td className="py-2 pr-3">
                      <Badge tone={row.status === "ok" ? "ok" : row.status === "warning" ? "warn" : "err"}>
                        {row.status === "ok" ? "lolos" : row.status === "warning" ? "peringatan" : "error"}
                      </Badge>
                    </td>
                    <td className="py-2 pr-3 text-[var(--dim)]">
                      {[...row.messages, ...row.lint.map((l) => `${l.id}: ${l.message}`)].join(" ") || "—"}
                    </td>
                    <td className="py-2 text-[var(--dim)]">{row.removed.join(", ") || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

// ---------- Playground ----------

/** Mendaftarkan custom element sungguhan dari IconNode untuk pratinjau. */
function WcPreview({
  icon, size, color, strokeWidth,
}: { icon: IconRecord; size: number; color: string; strokeWidth: number }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const tag = `pv-${icon.name}-${icon.canonicalHash.slice(0, 6)}`;
  useEffect(() => {
    if (!customElements.get(tag)) {
      const themed = themedIcon(icon);
      const node = themed.node;
      const shadowCss = themed.shadowCss;
      const style = icon.style;
      const viewBox = icon.viewBox;
      class PreviewIcon extends HTMLElement {
        static get observedAttributes() { return ["size", "color", "stroke-width", "title"]; }
        constructor() { super(); this.attachShadow({ mode: "open" }); }
        connectedCallback() { this.render(); }
        attributeChangedCallback() { if (this.isConnected) this.render(); }
        render() {
          const ns = "http://www.w3.org/2000/svg";
          const build = (n: IconNode): Element => {
            const el = document.createElementNS(ns, n[0]);
            for (const [k, v] of Object.entries(n[1] ?? {})) el.setAttribute(k, String(v));
            for (const child of n[2] ?? []) el.appendChild(build(child));
            return el;
          };
          const svg = document.createElementNS(ns, "svg");
          svg.setAttribute("viewBox", viewBox);
          svg.setAttribute("width", this.getAttribute("size") ?? "32");
          svg.setAttribute("height", this.getAttribute("size") ?? "32");
          if (style === "stroke") {
            svg.setAttribute("fill", "none");
            svg.setAttribute("stroke", this.getAttribute("color") ?? "currentColor");
            svg.setAttribute("stroke-width", this.getAttribute("stroke-width") ?? "2");
            svg.setAttribute("stroke-linecap", "round");
            svg.setAttribute("stroke-linejoin", "round");
          } else if (style === "fill") {
            svg.setAttribute("fill", this.getAttribute("color") ?? "currentColor");
          }
          svg.setAttribute("aria-hidden", "true");
          if (shadowCss) {
            const styleEl = document.createElementNS(ns, "style");
            styleEl.textContent = shadowCss;
            svg.appendChild(styleEl);
          }
          for (const child of node) svg.appendChild(build(child));
          this.shadowRoot?.replaceChildren(svg);
        }
      }
      customElements.define(tag, PreviewIcon);
    }
    const host = hostRef.current;
    if (!host) return;
    host.textContent = "";
    const el = document.createElement(tag);
    el.setAttribute("size", String(size));
    el.setAttribute("color", color);
    el.setAttribute("stroke-width", String(strokeWidth));
    host.appendChild(el);
  }, [tag, icon, size, color, strokeWidth]);
  return <div ref={hostRef} role="img" aria-label={`Web component ${icon.name}`} />;
}

function Playground({ data, notify }: { data: StudioState; notify: (m: string) => void }) {
  const [collectionId, setCollectionId] = useState(data.collections[0]?.id ?? "");
  const collection = data.collections.find((c) => c.id === collectionId) ?? data.collections[0];
  const icons = data.icons.filter((i) => !i.deletedAt && i.collectionId === collection?.id);
  const [size, setSize] = useState(48);
  const [color, setColor] = useState("#1d4ed8");
  const [strokeWidth, setStrokeWidth] = useState(2);
  const [bg, setBg] = useState<"terang" | "gelap" | "transparan">("terang");
  const [selectedName, setSelectedName] = useState("");
  const [codeTab, setCodeTab] = useState<"react" | "vue" | "angular" | "svelte" | "web-components" | "static">("react");
  const [showCompare, setShowCompare] = useState(false);
  const [compareA, setCompareA] = useState("");
  const [compareB, setCompareB] = useState("");

  const selected = icons.find((i) => i.name === selectedName) ?? icons[0];
  const pkg = data.packages.find((p) => p.collectionId === collection?.id && p.kind !== "images");
  const comp = selected ? componentName(selected.name, pkg?.prefix ?? "", pkg?.suffix ?? "") : "Heart";
  const reactPkg = pkg ? targetPackageName(pkg.name, pkg.scope, "react") : "@vektu/react";
  const vuePkg = pkg ? targetPackageName(pkg.name, pkg.scope, "vue") : "@vektu/vue";
  const angularPkg = pkg ? targetPackageName(pkg.name, pkg.scope, "angular") : "@vektu/angular";
  const sveltePkg = pkg ? targetPackageName(pkg.name, pkg.scope, "svelte") : "@vektu/svelte";
  const wcPkg = pkg ? targetPackageName(pkg.name, pkg.scope, "web-components") : "@vektu/wc";
  const selector = pkg ? angularSelector(pkg) : "app-icon";
  const wcTag = selected ? webComponentTag(pkg ?? { prefix: "" } as PackageRecord, selected.name) : "icon-heart";
  const dataName = selected
    ? `${selected.name.split("-").map((part, i) => (i === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1))).join("")}Icon`
    : "heartIcon";

  const snippets: Record<string, string> = {
    react: `import { ${comp} } from '${reactPkg}';\n\nexport function AksiCepat() {\n  return (\n    <${comp}\n      size={${size}}\n      strokeWidth={${strokeWidth}}\n      color="${color}"\n    />\n  );\n}`,
    vue: `<script setup>\nimport { ${comp} } from "${vuePkg}";\n</script>\n\n<template>\n  <${comp} :size="${size}" color="${color}" :stroke-width="${strokeWidth}" />\n</template>`,
    angular: `// app.config.ts — pola registry: daftarkan ikon yang dipakai\nimport { provideIcons, ${dataName} } from "${angularPkg}";\n\nexport const appConfig = { providers: [provideIcons(${dataName})] };\n\n<!-- template komponen (impor IconComponent standalone) -->\n<${selector} name="${selected?.name ?? "heart"}" [size]="${size}" color="${color}" [strokeWidth]="${strokeWidth}" />`,
    svelte: `<script>\n  import { ${comp} } from "${sveltePkg}";\n</script>\n\n<${comp} size={${size}} color="${color}" strokeWidth={${strokeWidth}} />`,
    "web-components": `<script type="module">\n  import "${wcPkg}/icons/${selected?.name ?? "heart"}";\n</script>\n\n<${wcTag} size="${size}" color="${color}" stroke-width="${strokeWidth}"></${wcTag}>`,
    static: `<!-- sprite -->\n<svg width="${size}" height="${size}" style="color:${color}">\n  <use href="sprite.svg#${selected?.name ?? "heart"}"></use>\n</svg>\n\n<!-- atau file tunggal: svg/${selected?.name ?? "heart"}.svg -->`,
  };

  const iconProps = (icon: IconRecord) => ({
    icon, size,
    color: icon.style === "multicolor" ? "currentColor" : color,
    strokeWidth,
  });
  const cmpA = icons.find((i) => i.name === compareA) ?? icons[0];
  const cmpB = icons.find((i) => i.name === compareB) ?? icons[1] ?? icons[0];
  const swatches = ["#1d4ed8", "#131b2e", "#a73400", "#ba1a1a"];

  const reset = () => {
    setSize(48);
    setColor("#1d4ed8");
    setStrokeWidth(2);
    setBg("terang");
    setShowCompare(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 border-b border-[var(--border)] pb-5">
        <h1 className="font-display text-[28px] font-bold leading-tight">Playground Ikon</h1>
        <span className="rounded border border-[var(--border)] bg-[var(--accent-soft)] px-2.5 py-1 text-[13px] font-medium text-[var(--accent)]">
          Interaktif
        </span>
        <button type="button" className={`${btnCls} ml-auto`} onClick={reset}>
          <NavGlyph d="M20 12a8 8 0 1 1-2.3-5.6M20 3v4h-4" /> Reset Pengaturan
        </button>
      </div>

      {/* Bar kontrol satu baris (layar Playground Stitch) */}
      <section aria-label="Kontrol playground" className="panel">
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-[minmax(220px,1.2fr)_minmax(220px,1.2fr)_auto_auto]">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.08em]">Ikon Terpilih</p>
            <div className="mt-2.5 flex items-center gap-3 rounded border border-[var(--border)] bg-[var(--surface2)] px-3 py-2">
              {selected && (
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded border border-[var(--border)] bg-[var(--surface)]">
                  <IconView icon={selected} size={22} color={color} strokeWidth={strokeWidth} />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <select
                  aria-label="Ikon terpilih playground"
                  className="w-full bg-transparent text-[15px] font-semibold outline-none"
                  value={selected?.name ?? ""}
                  onChange={(e) => setSelectedName(e.target.value)}
                >
                  {icons.map((i) => <option key={i.id} value={i.name}>{i.name}</option>)}
                </select>
                <select
                  aria-label="Koleksi playground"
                  className="w-full bg-transparent text-[13px] text-[var(--dim)] outline-none"
                  value={collection?.id ?? ""}
                  onChange={(e) => { setCollectionId(e.target.value); setSelectedName(""); }}
                >
                  {data.collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </span>
            </div>
          </div>

          <div>
            <div className="flex items-baseline justify-between">
              <p className="text-xs font-bold uppercase tracking-[0.08em]">Ukuran Ikon</p>
              <p className="mono text-sm font-medium text-[var(--accent)]">{size}px</p>
            </div>
            <input
              aria-label="Ukuran ikon"
              type="range" min={12} max={128} step={1}
              className="mt-3.5 w-full"
              value={size}
              onChange={(e) => setSize(Number(e.target.value))}
            />
            <div className="seg mt-2.5 flex-nowrap [&>button]:px-1.5 [&>button]:text-[13px]" role="group" aria-label="Ukuran ikon preset">
              {[16, 24, 32, 48, 64].map((s) => (
                <button key={s} type="button" aria-pressed={size === s} onClick={() => setSize(s)}>
                  {s}px
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-bold uppercase tracking-[0.08em]">Ketebalan Stroke</p>
            <div className="seg mt-2.5 w-64 max-w-full" role="group" aria-label="Ketebalan stroke playground">
              {[1.5, 2, 2.5, 3].map((w) => (
                <button key={w} type="button" aria-pressed={strokeWidth === w} onClick={() => setStrokeWidth(w)}>
                  {w}px
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-bold uppercase tracking-[0.08em]">Warna Ikon</p>
            <div className="mt-2.5 flex items-center gap-2">
              <span className="flex gap-1.5" role="group" aria-label="Warna ikon preset">
                {swatches.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Warna ikon ${c}`}
                    aria-pressed={color === c}
                    onClick={() => setColor(c)}
                    className={`h-9 w-9 rounded border-2 ${color === c ? "border-[var(--text)]" : "border-[var(--border)]"}`}
                    style={{ background: c }}
                  />
                ))}
              </span>
              <input
                aria-label="Nilai warna ikon"
                className="mono min-h-11 w-28 rounded border border-[var(--border)] bg-[var(--surface2)] px-3 py-2 text-sm"
                value={color}
                onChange={(e) => setColor(e.target.value)}
              />
              <input
                aria-label="Pilih warna ikon"
                type="color"
                className="h-11 w-11 shrink-0 cursor-pointer rounded border border-[var(--border)] bg-[var(--surface)] p-1"
                value={/^#[0-9a-f]{6}$/i.test(color) ? color : "#1d4ed8"}
                onChange={(e) => setColor(e.target.value)}
              />
            </div>
          </div>
        </div>
      </section>

      {icons.length === 0 || !selected ? (
        <Empty title="Koleksi ini kosong" hint="Impor SVG ke koleksi ini dulu, lalu kembali ke Playground." />
      ) : (
        <>
          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
            <section aria-label="Pratinjau ikon playground" className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)]">
              <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] bg-[var(--surface2)] px-4 py-3">
                {([
                  ["terang", "Terang"],
                  ["gelap", "Gelap"],
                  ["transparan", "Transparan"],
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className="chip"
                    aria-pressed={bg === id}
                    onClick={() => setBg(id)}
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  className="chip ml-auto"
                  aria-pressed={showCompare}
                  onClick={() => setShowCompare(!showCompare)}
                >
                  Bandingkan Ikon
                </button>
              </div>
              <div
                className={`relative flex h-[420px] items-center justify-center ${bg === "transparan" ? "checker" : "grid-paper"} ${bg === "gelap" ? "icon-theme-dark" : bg === "terang" ? "icon-theme-light" : ""}`}
                style={
                  bg === "gelap"
                    ? { backgroundColor: "#10151a", backgroundImage: "linear-gradient(rgba(45,212,191,0.12) 1px, transparent 1px), linear-gradient(90deg, rgba(45,212,191,0.12) 1px, transparent 1px)", backgroundSize: "24px 24px", color: "#e8eef2" }
                    : undefined
                }
              >
                <span className="flex items-center justify-center rounded border border-dashed border-[var(--border)] p-16">
                  <IconView {...iconProps(selected)} />
                </span>
                <span className="mono absolute bottom-4 right-4 rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[13px] text-[var(--text)]">
                  {size} × {size} px · {strokeWidth}px stroke
                </span>
              </div>
              <div className="border-t border-[var(--border)] px-4 py-3 text-sm">
                {(() => {
                  const report = contrastReport(selected);
                  return (
                    <>
                      <p>
                        <span className="font-semibold">Tema light/dark:</span>{" "}
                        {report.mode === "tokens"
                          ? <>token <span className="mono">--icon-c1…c{report.tokens.length}</span> — latar Terang/Gelap di atas memaksa nilai token mode itu; di aplikasi mengikuti toggle tema.</>
                          : <>berbasis <span className="mono">currentColor</span> — mengikuti warna teks/tema.</>}
                      </p>
                      {report.warnings.map((w) => (
                        <p key={w} className="mt-1.5 text-[var(--warn)]">
                          <Badge tone="warn">L015 · kontras</Badge> {w}
                        </p>
                      ))}
                    </>
                  );
                })()}
              </div>
              {showCompare && (
                <div className="border-t border-[var(--border)] p-4">
                  <h2 className="section-title">Bandingkan dua ikon</h2>
                  <div className="mt-3 grid grid-cols-2 gap-3">
                    {([
                      ["A", compareA, setCompareA, cmpA],
                      ["B", compareB, setCompareB, cmpB],
                    ] as const).map(([label, value, setter, icon]) => (
                      <div key={label}>
                        <Field label={`Ikon ${label}`}>
                          <select aria-label={`Pilih ikon pembanding ${label}`} className={inputCls}
                            value={value || icon?.name || ""} onChange={(e) => setter(e.target.value)}>
                            {icons.map((i) => <option key={i.id} value={i.name}>{i.name}</option>)}
                          </select>
                        </Field>
                        <div className="grid-paper mt-2 flex h-36 items-center justify-center rounded-lg border border-[var(--border)]">
                          {icon && <IconView {...iconProps(icon)} size={Math.max(size, 64)} />}
                        </div>
                        {icon && (
                          <p className="mt-1 text-center text-xs text-[var(--dim)]">
                            {icon.name} · {icon.style} · hash {icon.canonicalHash.slice(0, 8)}…
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <section aria-label="Cuplikan kode" className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface2)]">
              <div className="flex items-center gap-2 px-5 pt-5">
                <h2 className="section-title mr-auto">Cuplikan Kode</h2>
                <button
                  type="button"
                  className={primaryCls}
                  onClick={async () => notify((await copyText(snippets[codeTab] ?? "")) ? "Cuplikan kode disalin." : "Gagal menyalin.")}
                >
                  Salin Kode
                </button>
              </div>
              <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 border-b border-[var(--border)] px-5" role="tablist" aria-label="Framework cuplikan kode">
                {([
                  ["react", "React"],
                  ["vue", "Vue"],
                  ["angular", "Angular"],
                  ["svelte", "Svelte"],
                  ["web-components", "Web Components"],
                  ["static", "Static SVG"],
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={codeTab === id}
                    onClick={() => setCodeTab(id)}
                    className={`-mb-px whitespace-nowrap border-b-2 pb-2.5 text-sm ${
                      codeTab === id
                        ? "border-[var(--accent)] font-semibold text-[var(--accent)]"
                        : "border-transparent font-medium hover:text-[var(--accent)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {!pkg && (
                <p className="px-5 pt-3 text-xs text-[var(--dim)]">
                  Belum ada paket untuk koleksi ini; nama paket pada cuplikan adalah contoh. Buat paket di halaman Packages agar nama persis.
                </p>
              )}
              <pre className="mono overflow-x-auto p-5 text-sm leading-relaxed">{snippets[codeTab]}</pre>
              {selected.style === "multicolor" && (
                <p className="border-t border-[var(--border)] px-5 py-3 text-xs text-[var(--dim)]">
                  Ikon multicolor memakai token tema <span className="mono">--icon-c1…</span> dengan nilai
                  bawaan terang/gelap; timpa dari CSS, mis. <span className="mono">.dark {"{ --icon-c1: #f5f5f5; }"}</span>.
                  {codeTab === "svelte" ? " Target Svelte memakai light-dark() mengikuti color-scheme halaman." : ""}
                  {codeTab === "static" ? " File SVG/sprite menyertakan <style> token; sprite eksternal via <use> tidak selalu menerapkannya — inline-kan sprite untuk dukungan penuh." : ""}
                </p>
              )}
              {codeTab === "web-components" && (
                <div className="border-t border-[var(--border)] p-5">
                  <p className="text-xs font-semibold text-[var(--dim)]">
                    Pratinjau hidup: custom element &lt;{wcTag}&gt; terdaftar &amp; dirender (shadow DOM) di halaman ini
                  </p>
                  <div className="checker mt-2 flex h-24 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)]">
                    <WcPreview key={`${selected.id}-${selected.canonicalHash}`} icon={selected} size={size} color={color} strokeWidth={strokeWidth} />
                  </div>
                </div>
              )}
            </section>
          </div>

          <section aria-label="Pratinjau konteks UI" className="panel xl:max-w-[calc(57.5%-0.5rem)]">
            <h2 className="section-title">Pratinjau Konteks UI</h2>
            <div className="mt-5 grid gap-4 sm:grid-cols-3">
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface2)] p-4">
                <p className="text-xs font-bold uppercase tracking-[0.08em]">Tombol Aksi</p>
                <button type="button" className={`${primaryCls} mt-4 w-full`}>
                  <IconView icon={selected} size={20} color="currentColor" strokeWidth={strokeWidth} />
                  Aksi Cepat
                </button>
              </div>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface2)] p-4">
                <p className="text-xs font-bold uppercase tracking-[0.08em]">Kolom Input</p>
                <label className="mt-4 flex items-center gap-2 rounded border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5">
                  <IconView icon={selected} size={18} color={color} strokeWidth={strokeWidth} />
                  <input
                    aria-label="Contoh kolom input dengan ikon"
                    className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                    placeholder="Perintah cepat…"
                  />
                </label>
              </div>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface2)] p-4">
                <p className="text-xs font-bold uppercase tracking-[0.08em]">Lencana Status</p>
                <span className="mt-4 inline-flex items-center gap-1.5 rounded border border-[var(--border)] bg-[var(--accent-soft)] px-2.5 py-1.5 text-sm font-medium text-[var(--accent)]">
                  <IconView icon={selected} size={16} color={color} strokeWidth={strokeWidth} />
                  Aktif · Optimal
                </span>
              </div>
            </div>
            <div className="mt-5 space-y-4 border-t border-[var(--border)] pt-5 text-sm">
              <nav aria-label="Contoh item navigasi" className="flex flex-wrap gap-1 rounded-lg bg-[var(--surface2)] p-2">
                {icons.slice(0, 4).map((i) => (
                  <span key={i.id} className="flex items-center gap-1.5 rounded px-2 py-1.5 font-medium">
                    <IconView icon={i} size={18} color={color} strokeWidth={strokeWidth} /> {i.name}
                  </span>
                ))}
              </nav>
              <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
                {icons.slice(0, 3).map((i) => (
                  <li key={i.id} className="flex items-center gap-2 px-3 py-2.5">
                    <IconView icon={i} size={20} color={color} strokeWidth={strokeWidth} />
                    <span className="font-medium">{i.name}</span>
                    <span className="ml-auto text-xs text-[var(--dim)]">{i.metadata.categories.join(", ") || i.style}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section aria-label="Semua ikon koleksi playground" className="panel">
            <div className="flex flex-wrap items-baseline gap-2">
              <h2 className="section-title mr-auto">Semua Ikon {collection?.name}</h2>
              <p className="text-sm text-[var(--dim)]">
                {icons.length} ikon · props mengikuti gaya: stroke → size/color/strokeWidth · fill → size/color · multicolor → size saja
              </p>
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              {icons.map((icon) => (
                <button
                  key={icon.id} type="button"
                  onClick={() => setSelectedName(icon.name)}
                  aria-label={`Pilih ikon ${icon.name} untuk konteks dan cuplikan kode`}
                  aria-pressed={selected.id === icon.id}
                  className={`flex flex-col items-center gap-1.5 rounded-lg border p-3 ${
                    selected.id === icon.id ? "border-[var(--accent)] ring-1 ring-[var(--accent)]" : "border-[var(--border)] hover:border-[var(--accent)]"
                  }`}
                  style={{ minWidth: Math.max(80, Math.min(size, 64) + 28) }}
                >
                  <IconView {...iconProps(icon)} size={Math.min(size, 64)} />
                  <span className="mono max-w-24 truncate text-[11px]">{icon.name}</span>
                </button>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

// ---------- Packages & rilis ----------

interface Gate { gate: string; status: string; detail: string }
interface BuildPreview {
  ok: boolean; message: string; iconCount: number; gates: Gate[];
  diff: { added: string[]; removed: string[]; renamed: { from: string; to: string; aliasKept: boolean }[]; changed: string[] };
  suggestedBump: string; bumpReason: string; nextVersion: string; prevVersion: string;
}

function gateBadge(status: string) {
  if (status === "lolos") return <Badge tone="ok">lolos</Badge>;
  if (status === "gagal") return <Badge tone="err">gagal</Badge>;
  return <Badge tone="warn">peringatan</Badge>;
}

function Packages({
  data, invalidate, notify, askConfirm,
}: {
  data: StudioState;
  invalidate: () => void;
  notify: (m: string) => void;
  askConfirm: (c: ConfirmState) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>("");
  const selected = data.packages.find((p) => p.id === selectedId) ?? data.packages[0] ?? null;
  const editing = data.packages.find((p) => p.id === editingId) ?? null;

  const remove = useMutation({
    mutationFn: (id: string) => api.deletePackage({ id }),
    onSuccess: (res) => { notify(res.message); invalidate(); },
    onError: (e) => notify(`Gagal menghapus paket: ${String(e)}`),
  });

  const activeIcons = data.icons.filter((i) => !i.deletedAt);
  const activeSheets = data.images.filter((i) => !i.deletedAt && i.kind !== "illustration");
  const draftUnknown = activeIcons.filter(
    (i) => i.status === "draft" || !i.metadata.license.trim() || i.metadata.license.toLowerCase() === "unknown",
  );
  const lintBad = activeIcons.filter((i) => i.lintStatus === "error");
  const gateOk = draftUnknown.length === 0 && lintBad.length === 0;
  const latestRelease = data.releases[0];
  const targetCards: { id: string; name: string; pkgName: string; format: string; count: string; glyph: string }[] = [
    { id: "react", name: "React", pkgName: "@vektu/react", format: "ESM / CJS", count: `${activeIcons.length} ikon`, glyph: "M8 6 3 12l5 6M16 6l5 6-5 6" },
    { id: "vue", name: "Vue", pkgName: "@vektu/vue", format: "Vue 3 SFC", count: `${activeIcons.length} ikon`, glyph: "M4 5l8 9 8-9M8 5l4 4.5L16 5" },
    { id: "angular", name: "Angular", pkgName: "@vektu/angular", format: "Standalone", count: `${activeIcons.length} ikon`, glyph: "M12 3l8 4.5v9L12 21l-8-4.5v-9z" },
    { id: "svelte", name: "Svelte", pkgName: "@vektu/svelte", format: "Svelte 5", count: `${activeIcons.length} ikon`, glyph: "M13 3 5 13h5l-1 8 8-10h-5z" },
    { id: "web-components", name: "Web Components", pkgName: "@vektu/wc", format: "Custom Elem", count: `${activeIcons.length} ikon`, glyph: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" },
    { id: "static", name: "Static SVG", pkgName: "@vektu/svg", format: "SVGO Clean", count: `${activeIcons.length} ikon`, glyph: "M9 9h11v11H9zM5 15H4V4h11v1" },
    { id: "iconify", name: "Iconify", pkgName: "@vektu/iconify", format: "JSON Set", count: `${activeIcons.length} ikon`, glyph: "M8 4H6a2 2 0 0 0-2 2v2M16 4h2a2 2 0 0 1 2 2v2M8 20H6a2 2 0 0 1-2-2v-2M16 20h2a2 2 0 0 0 2-2v-2" },
    { id: "images", name: "Paket Images", pkgName: "@vektu/images", format: "PNG / WebP", count: `${activeSheets.length} sheet`, glyph: "M4 5h16v14H4zM4 15l5-5 4 4 3-3 4 4M9 9h.01" },
  ];
  const openTarget = (targetId: string) => {
    const existing = data.packages.find((p) =>
      targetId === "images" ? p.kind === "images" : p.kind !== "images" && p.targets.includes(targetId as Target),
    );
    if (existing) {
      setSelectedId(existing.id);
      notify(`Paket ${existing.name} dipilih di bawah.`);
    } else {
      setEditingId("new");
      notify("Buat paket dulu untuk target ini, lalu build rilisnya.");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="flex flex-wrap items-center gap-2">
          <span className="eyebrow">Distribusi &amp; Ekspor</span>
          <span className="text-[var(--dim)]">/</span>
          <span className="mono text-sm text-[var(--dim)]">
            Target {latestRelease ? `v${latestRelease.version}` : "v1.0.0"}
          </span>
        </p>
        <div className="mt-1.5 flex flex-wrap items-end gap-3">
          <span className="mr-auto">
            <h1 className="page-title">Packages &amp; Rilis</h1>
            <p className="mt-1.5 text-[15px] text-[var(--dim)]">
              Bangun dan terbitkan paket ikon ke 7 target framework serta paket gambar
            </p>
          </span>
          <span className="inline-flex items-center gap-2 rounded border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-sm font-medium">
            <NavGlyph d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6zM9 12l2 2 4-4" />
            Build Deterministik
          </span>
        </div>
      </div>

      <section aria-label="Status rilis paket" className="panel flex flex-wrap items-center gap-4">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--accent-soft)] text-[var(--accent)]">
          <NavGlyph d="M12 15c5-3.5 7-8 7-12-4 0-8.5 2-12 7l-3 7 7-3zM9 12l3 3M5 15c-1.5 1.2-2 5-2 5s3.8-.5 5-2" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[17px] font-medium">
            {latestRelease
              ? `Rilis terakhir v${latestRelease.version} — ${data.releases.length} arsip immutable tersimpan`
              : "Belum ada rilis paket yang diterbitkan — Siap untuk build perdana v1.0.0"}
          </span>
          <span className="mt-0.5 block text-sm text-[var(--dim)]">
            {gateOk
              ? "Semua 7 target framework dan 1 paket gambar telah lolos pemeriksaan pra-rilis."
              : `${draftUnknown.length} draf/lisensi unknown dan ${lintBad.length} error lint masih memblokir gate rilis.`}
          </span>
        </span>
        <button
          type="button"
          className={primaryCls}
          onClick={() => {
            if (data.packages.length === 0) setEditingId("new");
            else notify("Pilih paket di bawah, jalankan pratinjau gate, lalu build rilisnya.");
          }}
        >
          {latestRelease ? "Bangun Rilis Berikutnya" : "Bangun & Terbitkan v1.0.0"}
        </button>
      </section>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <section aria-label="Target paket ikon dan images">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="section-title mr-auto">7 Target Paket Ikon + Paket Images</h2>
            <p className="text-sm text-[var(--dim)]">8 Target Aktif</p>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {targetCards.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => openTarget(t.id)}
                aria-label={`Target paket ${t.name}, ${t.count}, siap build`}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 text-left transition-colors hover:border-[var(--accent)]"
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="flex h-11 w-11 items-center justify-center rounded border border-[var(--border)] bg-[var(--surface2)] text-[var(--accent)]">
                    <NavGlyph d={t.glyph} />
                  </span>
                  <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--accent)]">
                    Siap Build
                  </span>
                </span>
                <span className="font-display mt-4 block text-lg font-bold">{t.name}</span>
                <span className="mono mt-0.5 block text-sm text-[var(--dim)]">{t.pkgName}</span>
                <span className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-3.5 text-sm">
                  <span>{t.count}</span>
                  <span className="mono text-[13px] text-[var(--dim)]">{t.format}</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <aside aria-label="Pratinjau build dan gate keamanan" className="rounded-lg border border-[var(--border)] bg-[var(--surface2)] p-5 sm:p-6 xl:sticky xl:top-20">
          <div className="flex items-start justify-between gap-2">
            <h2 className="section-title">Pratinjau Build &amp; Gate Keamanan</h2>
            <span className="text-[var(--accent)]">
              <NavGlyph d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" />
            </span>
          </div>
          <div className="mt-5 panel">
            <div className="flex items-center justify-between gap-2">
              <p className="font-medium">License &amp; Lint Gate</p>
              {gateOk ? <Badge tone="ok">Lolos</Badge> : <Badge tone="warn">Terblokir</Badge>}
            </div>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              Sanitizer Allowlist &amp; Linter L001–L015 {lintBad.length === 0 ? "valid" : `${lintBad.length} error`},{" "}
              {draftUnknown.length} draf unknown terblokir.
            </p>
          </div>
          <div className="mt-4 divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)]">
            <div className="flex items-center justify-between gap-3 p-4 text-sm">
              <span>Saran Semver</span>
              <span className="mono font-medium">
                {latestRelease ? `v${latestRelease.version} (Terakhir)` : "v1.0.0 (Rilis Perdana)"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 p-4 text-sm">
              <span>Ringkasan Diff</span>
              <span className="mono text-right font-medium text-[var(--accent)]">
                {latestRelease
                  ? `+${latestRelease.diff.added.length} ikon, ${latestRelease.diff.changed.length} berubah`
                  : `+${activeIcons.length} ikon baru, +${activeSheets.length} sheet gambar`}
              </span>
            </div>
          </div>
          <div className="mt-6">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-medium">Rilis Immutable (Arsip ZIP)</h3>
              <p className="mono text-[13px] text-[var(--dim)]">{data.releases.length} arsip</p>
            </div>
            {data.releases.length === 0 ? (
              <div className="mt-3 rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-8 text-center">
                <p className="text-sm leading-relaxed text-[var(--dim)]">
                  Belum ada arsip ZIP rilis. Rilis immutable yang sudah diterbitkan dapat diunduh kapan saja.
                </p>
              </div>
            ) : (
              <ul className="mt-3 space-y-2 text-sm">
                {data.releases.slice(0, 5).map((r) => {
                  const pkg = data.packages.find((p) => p.id === r.packageId);
                  return (
                    <li key={r.id} className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5">
                      <span className="font-semibold">v{r.version}</span>
                      <span className="min-w-0 flex-1 truncate text-[var(--dim)]">
                        {pkg ? `${pkg.scope ? `@${pkg.scope}/` : ""}${pkg.name}` : "paket"} · {r.fileCount} file
                      </span>
                      <span className="text-xs text-[var(--dim)]">{new Date(r.createdAt).toLocaleDateString("id-ID")}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <p className="mt-5 text-xs leading-relaxed text-[var(--dim)]">
            Aplikasi tidak menyimpan token npm dan tidak publish sendiri — unduh ZIP rilis atau pakai templat CI.
            Angular = pola registry source TypeScript (bukan ng-packagr terverifikasi).
          </p>
        </aside>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-[var(--border)] pt-6">
        <h2 className="section-title mr-auto">Kelola Paket</h2>
        <button type="button" className={primaryCls} onClick={() => setEditingId("new")}>
          Paket baru
        </button>
      </div>

      {editingId !== null && (
        <PackageForm
          key={editingId}
          data={data}
          initial={editing}
          close={() => setEditingId(null)}
          invalidate={invalidate}
          notify={notify}
          onSaved={(id) => setSelectedId(id)}
        />
      )}

      {data.packages.length === 0 ? (
        <Empty
          title="Belum ada paket"
          hint="Buat paket ikon dari koleksi Contoh atau paket images dari contoh gambar, lalu build rilis dan unduh ZIP-nya."
          action={<button type="button" className={primaryCls} onClick={() => setEditingId("new")}>Buat paket pertama</button>}
        />
      ) : (
        <>
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Pilih paket">
            {data.packages.map((p) => (
              <button
                key={p.id} type="button" role="tab" aria-selected={selected?.id === p.id}
                onClick={() => setSelectedId(p.id)}
                className={`rounded-full px-3 py-1.5 text-sm font-medium ${
                  selected?.id === p.id ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface)]"
                }`}
              >
                {p.scope ? `@${p.scope}/` : ""}{p.name}{p.kind === "images" ? " · images" : ""}
              </button>
            ))}
          </div>
          {selected && selected.kind === "images" && (
            <ImagesPackageDetail
              key={selected.id}
              pkg={selected}
              images={data.images}
              releases={data.releases.filter((r) => r.packageId === selected.id)}
              invalidate={invalidate}
              notify={notify}
              onEdit={() => setEditingId(selected.id)}
              onDelete={() =>
                askConfirm({
                  title: `Hapus paket "${selected.name}"?`,
                  body: "Paket yang sudah punya rilis immutable tidak bisa dihapus.",
                  confirmLabel: "Hapus paket",
                  onConfirm: () => remove.mutate(selected.id),
                })
              }
              renderRelease={(releaseId) => (
                <ReleaseDetail pkg={selected} releaseId={releaseId} notify={notify} />
              )}
            />
          )}
          {selected && selected.kind !== "images" && (
            <PackageDetail
              key={selected.id}
              data={data}
              pkg={selected}
              invalidate={invalidate}
              notify={notify}
              onEdit={() => setEditingId(selected.id)}
              onDelete={() =>
                askConfirm({
                  title: `Hapus paket "${selected.name}"?`,
                  body: "Paket yang sudah punya rilis immutable tidak bisa dihapus.",
                  confirmLabel: "Hapus paket",
                  onConfirm: () => remove.mutate(selected.id),
                })
              }
            />
          )}
        </>
      )}
    </div>
  );
}

function PackageForm({
  data, initial, close, invalidate, notify, onSaved,
}: {
  data: StudioState;
  initial: PackageRecord | null;
  close: () => void;
  invalidate: () => void;
  notify: (m: string) => void;
  onSaved: (id: string) => void;
}) {
  const [kind, setKind] = useState<"icons" | "images">(initial?.kind ?? "icons");
  const [imageAssetIds, setImageAssetIds] = useState<string[]>(initial?.imageAssetIds ?? []);
  const [imageSizes, setImageSizes] = useState<number[]>(initial?.imageSizes ?? [128, 256, 512]);
  const [imageFormats, setImageFormats] = useState<string[]>(initial?.imageFormats ?? ["webp", "png"]);
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? "./");
  const [budgetKb, setBudgetKb] = useState(Math.round((initial?.budgetBytes ?? 5_000_000) / 1024));
  const [name, setName] = useState(initial?.name ?? "my-icons");
  const [scope, setScope] = useState(initial?.scope ?? "");
  const [targets, setTargets] = useState<Target[]>(initial?.targets ?? ["react", "vue", "static", "iconify"]);
  const [collectionId, setCollectionId] = useState(initial?.collectionId ?? data.collections[0]?.id ?? "");
  const [prefix, setPrefix] = useState(initial?.prefix ?? "");
  const [suffix, setSuffix] = useState(initial?.suffix ?? "");
  const [size, setSize] = useState(initial?.defaults.size ?? 24);
  const [strokeWidth, setStrokeWidth] = useState(initial?.defaults.strokeWidth ?? 2);
  const [color, setColor] = useState(initial?.defaults.color ?? "currentColor");
  const [license, setLicense] = useState(initial?.license ?? "MIT");
  const [repository, setRepository] = useState(initial?.repository ?? "");
  const [keywords, setKeywords] = useState((initial?.keywords ?? ["icons", "svg"]).join(", "));
  const [error, setError] = useState("");
  const allImagesQuery = useImageMetadataCollection(kind === "images", [], null);
  const packageImages = allImagesQuery.data ?? [];

  const save = useMutation({
    mutationFn: () =>
      api.savePackage({
        id: initial?.id, name: name.trim(), scope: scope.trim(),
        kind, targets: kind === "icons" ? targets : [], collectionId,
        imageAssetIds, imageSizes, imageFormats: imageFormats as ("webp" | "png" | "avif")[],
        baseUrl: baseUrl.trim(), budgetBytes: Math.max(10, budgetKb) * 1024,
        prefix: prefix.trim(), suffix: suffix.trim(),
        defaults: { size, strokeWidth, color: color.trim() },
        license: license.trim(), repository: repository.trim(),
        keywords: keywords.split(",").map((k) => k.trim()).filter(Boolean),
      }),
    onSuccess: (res) => {
      if (!res.ok) { setError(res.message); return; }
      notify(res.message);
      invalidate();
      onSaved(res.id);
      close();
    },
    onError: (e) => setError(String(e)),
  });

  const toggleTarget = (t: Target) =>
    setTargets((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));

  return (
    <form
      className="panel"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) { setError("Nama paket wajib diisi."); return; }
        if (kind === "icons" && !targets.length) { setError("Pilih minimal satu target."); return; }
        if (kind === "images" && !imageAssetIds.length) { setError("Pilih minimal satu aset gambar/ilustrasi."); return; }
        if (kind === "images" && (!imageSizes.length || !imageFormats.length)) { setError("Pilih minimal satu ukuran dan satu format."); return; }
        save.mutate();
      }}
    >
      <h2 className="section-title">{initial ? `Edit paket ${initial.name}` : "Paket baru"}</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {kind === "icons"
          ? <>Nama keluaran per target memakai akhiran target, mis. <code>{targetPackageName(name || "my-icons", scope, "react")}</code>.</>
          : <>Paket images memakai nama apa adanya: <code>{scope ? `@${scope.replace(/^@/, "")}/` : ""}{name || "images"}</code> (manifest + wrapper picture/srcset).</>}
      </p>
      <div className="mt-3 flex flex-wrap gap-1" role="tablist" aria-label="Jenis paket">
        {([["icons", "Paket ikon"], ["images", "Paket images"]] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={kind === id}
            disabled={Boolean(initial)}
            onClick={() => { setKind(id); if (id === "images" && name === "my-icons") setName("images"); }}
            className={`rounded-full px-3 py-1.5 text-sm font-medium disabled:opacity-60 ${kind === id ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface2)]"}`}>
            {label}
          </button>
        ))}
        {initial && <span className="self-center text-xs text-[var(--dim)]">Jenis paket tidak bisa diubah setelah dibuat.</span>}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Nama paket npm">
          <input {...FIELDS.savePackage.name} className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="my-icons" />
        </Field>
        <Field label="Scope (opsional, tanpa @)">
          <input {...FIELDS.savePackage.scope} className={inputCls} value={scope} onChange={(e) => setScope(e.target.value)} placeholder="nama-kamu" />
        </Field>
        {kind === "icons" && (
          <>
            <Field label="Koleksi sumber">
              <select aria-label="Koleksi sumber paket" className={inputCls} value={collectionId} onChange={(e) => setCollectionId(e.target.value)}>
                {data.collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Prefix penamaan komponen / selector">
              <input {...FIELDS.savePackage.prefix} className={inputCls} value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="opsional, mis. app" />
            </Field>
            <Field label="Suffix penamaan komponen">
              <input {...FIELDS.savePackage.suffix} className={inputCls} value={suffix} onChange={(e) => setSuffix(e.target.value)} placeholder="opsional, mis. Icon" />
            </Field>
          </>
        )}
        <Field label="Lisensi paket">
          <input {...FIELDS.savePackage.license} className={inputCls} value={license} onChange={(e) => setLicense(e.target.value)} />
        </Field>
        {kind === "images" && (
          <>
            <Field label="baseUrl / CDN aset">
              <input {...FIELDS.savePackage.baseUrl} aria-label="baseUrl paket images" className={inputCls} value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)} placeholder="./ atau https://cdn.example.com/assets/" />
            </Field>
            <Field label="Anggaran ukuran paket (KB, peringatan bila lewat)">
              <input aria-label="Anggaran ukuran paket images KB" type="number" min={10} className={inputCls}
                value={budgetKb} onChange={(e) => setBudgetKb(Number(e.target.value) || 0)} />
            </Field>
          </>
        )}
        {kind === "icons" && (<>
        <Field label="Default size">
          <input {...FIELDS.savePackage.defaults.size} aria-label="Default size" type="number" className={inputCls} value={size} onChange={(e) => setSize(Number(e.target.value))} />
        </Field>
        <Field label="Default strokeWidth">
          <input {...FIELDS.savePackage.defaults.strokeWidth} aria-label="Default strokeWidth" type="number" step="0.25" className={inputCls} value={strokeWidth} onChange={(e) => setStrokeWidth(Number(e.target.value))} />
        </Field>
        <Field label="Default color">
          <input {...FIELDS.savePackage.defaults.color} className={inputCls} value={color} onChange={(e) => setColor(e.target.value)} />
        </Field>
        </>)}
        <Field label="Repository (opsional)">
          <input {...FIELDS.savePackage.repository} className={inputCls} value={repository} onChange={(e) => setRepository(e.target.value)} placeholder="https://github.com/…" />
        </Field>
        <Field label="Keywords (pisah koma)">
          <input className={inputCls} value={keywords} onChange={(e) => setKeywords(e.target.value)} />
        </Field>
      </div>
      {kind === "icons" ? (
        <fieldset className="mt-3">
          <legend className="text-xs font-semibold text-[var(--dim)]">Target framework</legend>
          <div className="mt-1 flex flex-wrap gap-3">
            {(["react", "vue", "angular", "svelte", "web-components", "static", "iconify"] as Target[]).map((t) => (
              <label key={t} className="flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" checked={targets.includes(t)} onChange={() => toggleTarget(t)} className="h-5 w-5" />
                {t}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-[var(--dim)]">
            Angular = pola registry source TypeScript (bukan ng-packagr terverifikasi).
            Web Components = satu custom element per ikon.
          </p>
        </fieldset>
      ) : (
        <div className="mt-3 space-y-3">
          <fieldset>
            <legend className="text-xs font-semibold text-[var(--dim)]">Aset gambar/ilustrasi (source-sheet tidak dipaketkan)</legend>
            {allImagesQuery.isPending && <p role="status" className="text-xs text-[var(--dim)]">Memuat metadata seluruh aset…</p>}
            {allImagesQuery.isError && <p role="alert" className="text-xs text-[var(--err)]">Metadata gambar gagal dimuat: {String(allImagesQuery.error)}</p>}
            <div className="mt-1 flex max-h-44 flex-wrap gap-2 overflow-y-auto">
              {packageImages.filter((i) => !i.deletedAt && i.kind !== "source-sheet").map((asset) => (
                <label key={asset.id} className="flex items-center gap-2 rounded-lg border border-[var(--border)] px-2 py-1.5 text-sm font-medium">
                  <input type="checkbox" className="h-5 w-5"
                    checked={imageAssetIds.includes(asset.id)}
                    onChange={() => setImageAssetIds((prev) =>
                      prev.includes(asset.id) ? prev.filter((x) => x !== asset.id) : [...prev, asset.id])} />
                  {asset.name} <span className="text-xs text-[var(--dim)]">{asset.kind}</span>
                </label>
              ))}
              {packageImages.filter((i) => !i.deletedAt && i.kind !== "source-sheet").length === 0 && (
                <p className="text-sm text-[var(--dim)]">Belum ada aset. Impor gambar/ilustrasi dulu.</p>
              )}
            </div>
          </fieldset>
          <div className="flex flex-wrap gap-6">
            <fieldset>
              <legend className="text-xs font-semibold text-[var(--dim)]">Ukuran keluaran (px lebar)</legend>
              <div className="mt-1 flex flex-wrap gap-3">
                {[64, 128, 256, 512, 1024].map((w) => (
                  <label key={w} className="flex items-center gap-2 text-sm font-medium">
                    <input type="checkbox" className="h-5 w-5" checked={imageSizes.includes(w)}
                      onChange={() => setImageSizes((prev) =>
                        prev.includes(w) ? prev.filter((x) => x !== w) : [...prev, w].sort((a, b) => a - b))} />
                    {w}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="text-xs font-semibold text-[var(--dim)]">Format (AVIF hanya bila browser mendukung encode)</legend>
              <div className="mt-1 flex flex-wrap gap-3">
                {["webp", "png", "avif"].map((f) => (
                  <label key={f} className="flex items-center gap-2 text-sm font-medium">
                    <input type="checkbox" className="h-5 w-5" checked={imageFormats.includes(f)}
                      onChange={() => setImageFormats((prev) =>
                        prev.includes(f) ? prev.filter((x) => x !== f) : [...prev, f])} />
                    {f}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        </div>
      )}
      <p className="mt-2 text-xs text-[var(--dim)]">
        A11y bawaan komponen: aria-hidden untuk ikon dekoratif; prop title menambah &lt;title&gt; + role="img".
      </p>
      {error && <p role="alert" className="mt-3 text-sm font-medium text-[var(--err)]">{error}</p>}
      <div className="mt-4 flex gap-2">
        <button type="submit" className={primaryCls} disabled={save.isPending}>
          {save.isPending ? "Menyimpan…" : "Simpan paket"}
        </button>
        <button type="button" className={btnCls} onClick={close}>Batal</button>
      </div>
    </form>
  );
}

function PackageDetail({
  data, pkg, invalidate, notify, onEdit, onDelete,
}: {
  data: StudioState;
  pkg: PackageRecord;
  invalidate: () => void;
  notify: (m: string) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const collection = data.collections.find((c) => c.id === pkg.collectionId);
  const icons = data.icons.filter((i) => i.collectionId === pkg.collectionId && !i.deletedAt);
  const releases = data.releases.filter((r) => r.packageId === pkg.id);
  const [licenseOverride, setLicenseOverride] = useState(false);
  const [preview, setPreview] = useState<BuildPreview | null>(null);
  const [version, setVersion] = useState("");
  const [overrideNote, setOverrideNote] = useState("");
  const [buildResult, setBuildResult] = useState<{ ok: boolean; message: string; gates: Gate[]; stages: { stage: string; status: string; detail: string }[] } | null>(null);
  const [openReleaseId, setOpenReleaseId] = useState<string>("");

  const previewMut = useMutation({
    mutationFn: () => api.previewBuild({ packageId: pkg.id, licenseOverride }),
    onSuccess: (res) => {
      const p = res as unknown as BuildPreview;
      setPreview(p);
      if (p.ok) setVersion(p.nextVersion);
      else notify(p.message);
    },
    onError: (e) => notify(`Pratinjau build gagal: ${String(e)}`),
  });
  const buildMut = useMutation({
    mutationFn: () =>
      api.buildRelease({ packageId: pkg.id, version: version.trim(), licenseOverride, overrideNote }),
    onSuccess: (res) => {
      setBuildResult(res as unknown as typeof buildResult);
      notify(res.message);
      invalidate();
      if (res.ok && res.releaseId) setOpenReleaseId(res.releaseId);
    },
    onError: (e) => notify(`Build gagal: ${String(e)}`),
  });

  return (
    <div className="space-y-4">
      <section aria-label={`Paket ${pkg.name}`} className="panel">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto font-bold">{pkg.scope ? `@${pkg.scope}/` : ""}{pkg.name}</h2>
          {pkg.targets.map((t) => <Badge key={t} tone="dim">{t}</Badge>)}
          <button type="button" className={btnCls} onClick={onEdit}>Edit konfigurasi</button>
          <button type="button" className={btnCls} onClick={onDelete}>Hapus paket</button>
        </div>
        <p className="mt-2 text-sm text-[var(--dim)]">
          Koleksi {collection?.name ?? "—"} · {icons.length} ikon aktif · default size {pkg.defaults.size},
          strokeWidth {pkg.defaults.strokeWidth}, color {pkg.defaults.color} · lisensi {pkg.license || "—"}
          {pkg.prefix || pkg.suffix ? ` · penamaan prefix "${pkg.prefix}" suffix "${pkg.suffix}"` : ""}
        </p>
        <ul className="mt-2 text-sm">
          {pkg.targets.map((t) => (
            <li key={t}><code>npm install {targetPackageName(pkg.name, pkg.scope, t)}</code></li>
          ))}
        </ul>
      </section>

      <section aria-label="Build rilis" className="panel">
        <h2 className="section-title">Build rilis baru</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Tahap: license gate → lint gate → codegen deterministik → verifikasi → pack manifest → rilis immutable.
          Gate gagal = rilis tidak dibuat.
        </p>
        <label className="mt-3 flex items-start gap-2 text-sm font-medium">
          <input type="checkbox" checked={licenseOverride} onChange={(e) => setLicenseOverride(e.target.checked)} className="mt-0.5 h-5 w-5" />
          Override license gate (tercatat di rilis) — hanya bila kamu sadar ada ikon berlisensi unknown/tanpa sumber.
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnCls} disabled={previewMut.isPending} onClick={() => previewMut.mutate()}>
            {previewMut.isPending ? "Memeriksa…" : "Pratinjau gate, diff & semver"}
          </button>
        </div>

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
                Diff vs {preview.prevVersion ? `v${preview.prevVersion}` : "rilis pertama"} ({preview.iconCount} ikon)
              </p>
              <ul className="mt-1 space-y-0.5 text-[var(--dim)]">
                <li>Ditambah: {preview.diff.added.join(", ") || "—"}</li>
                <li>Dihapus: {preview.diff.removed.join(", ") || "—"}</li>
                <li>Diganti nama: {preview.diff.renamed.map((r) => `${r.from} → ${r.to}${r.aliasKept ? " (alias dipertahankan)" : " (tanpa alias)"}`).join(", ") || "—"}</li>
                <li>Berubah: {preview.diff.changed.join(", ") || "—"}</li>
              </ul>
              <p className="mt-2">
                Saran semver: <Badge tone="dim">{preview.suggestedBump}</Badge> {preview.bumpReason}
                {preview.suggestedBump === "none" && (
                  <span className="font-medium text-[var(--warn)]"> Peringatan: tidak ada perubahan; rilis baru hanya bila memang disengaja (catat alasannya).</span>
                )}
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Versi rilis (semver, bisa override saran)">
                <input {...FIELDS.buildRelease.version} aria-label="Versi rilis" className={inputCls} value={version}
                  onChange={(e) => setVersion(e.target.value)} placeholder="0.1.0" />
              </Field>
              <Field label="Catatan override (tercatat bila versi menyimpang dari saran)">
                <input {...FIELDS.buildRelease.overrideNote} aria-label="Catatan override versi" className={inputCls} value={overrideNote}
                  onChange={(e) => setOverrideNote(e.target.value)} />
              </Field>
            </div>
            <button
              type="button" className={primaryCls}
              disabled={buildMut.isPending || !version.trim()}
              onClick={() => buildMut.mutate()}
            >
              {buildMut.isPending ? "Membangun…" : `Build & buat rilis ${version || ""}`}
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

      <section aria-label="Daftar rilis" className="panel">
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
                  <button
                    type="button" className={`${btnCls} ml-auto`}
                    aria-expanded={openReleaseId === r.id}
                    onClick={() => setOpenReleaseId(openReleaseId === r.id ? "" : r.id)}
                  >
                    {openReleaseId === r.id ? "Tutup detail" : "Detail & unduh"}
                  </button>
                </div>
                <p className="mt-1 text-sm text-[var(--dim)]">
                  +{r.diff.added.length} ditambah · −{r.diff.removed.length} dihapus ·{" "}
                  {r.diff.renamed.length} rename · {r.diff.changed.length} berubah · saran {r.suggestedBump}
                  {r.overrideNote ? ` · override: ${r.overrideNote}` : ""}
                </p>
                {openReleaseId === r.id && <ReleaseDetail pkg={pkg} releaseId={r.id} notify={notify} />}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ReleaseDetail({ pkg, releaseId, notify }: { pkg: PackageRecord; releaseId: string; notify: (m: string) => void }) {
  const query = useQuery({
    queryKey: ["release", releaseId],
    queryFn: async () => {
      const res = await api.getRelease({ id: releaseId });
      return res.release as unknown as ReleaseRecord;
    },
  });
  const release = query.data;
  if (query.isPending) return <p role="status" className="mt-3 text-sm text-[var(--dim)]">Memuat detail rilis…</p>;
  if (query.error || !release) {
    return (
      <p className="mt-3 text-sm text-[var(--err)]">
        Gagal memuat rilis. <button type="button" className="underline" onClick={() => query.refetch()}>Coba lagi</button>
      </p>
    );
  }
  const ci = ciTemplate(pkg);
  return (
    <div className="mt-3 space-y-3 border-t border-[var(--border)] pt-3 text-sm">
      <div className="flex flex-wrap gap-2">
        <button
          type="button" className={primaryCls}
          onClick={() => {
            download(
              `${pkg.name}-${release.version}.zip`,
              zipStore(release.files) as BlobPart,
              "application/zip",
            );
            notify(`ZIP rilis ${release.version} diunduh (${release.files.length} file).`);
          }}
        >
          Unduh ZIP paket
        </button>
        <button type="button" className={btnCls}
          onClick={async () => notify((await copyText(ci)) ? "Templat CI disalin." : "Gagal menyalin.")}>
          Salin templat CI GitHub Actions
        </button>
        <button type="button" className={btnCls}
          onClick={() => download("publish.yml", ci, "text/yaml")}>
          Unduh publish.yml
        </button>
      </div>
      <p className="text-[var(--dim)]">
        Manifest hash <code>{release.manifestHash}</code> · ZIP dibuat deterministik dari manifest file rilis ini.
        Aplikasi tidak menyimpan token npm dan tidak publish sendiri; templat CI memakai secret NPM_TOKEN milikmu.
      </p>
      <div>
        <h3 className="font-bold">Instalasi</h3>
        <pre className="mt-1 overflow-x-auto rounded-lg bg-[var(--surface2)] p-3 text-xs">
          {pkg.kind === "images"
            ? `npm install ${pkg.scope ? `@${pkg.scope}/` : ""}${pkg.name}@${release.version}`
            : pkg.targets.map((t) => `npm install ${targetPackageName(pkg.name, pkg.scope, t)}@${release.version}`).join("\n")}
        </pre>
      </div>
      <div>
        <h3 className="font-bold">Hasil verifikasi</h3>
        <ul className="mt-1 space-y-1">
          {release.verification.map((g) => (
            <li key={g.gate}>{gateBadge(g.status)} <span className="font-medium">{g.gate}</span> — <span className="text-[var(--dim)]">{g.detail}</span></li>
          ))}
        </ul>
      </div>
      <div>
        <h3 className="font-bold">Changelog</h3>
        <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-[var(--surface2)] p-3 text-xs">{release.changelog}</pre>
      </div>
      <div>
        <h3 className="font-bold">File hasil codegen ({release.files.length})</h3>
        <ul className="mt-1 max-h-56 space-y-0.5 overflow-auto font-mono text-xs text-[var(--dim)]">
          {release.files.map((f) => (
            <li key={f.path}>{f.path} <span>({f.encoding === "base64" ? Math.floor((f.content.length * 3) / 4) : new TextEncoder().encode(f.content).length} B)</span></li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// ---------- Settings ----------

function Settings({
  data, invalidate, notify, askConfirm,
}: {
  data: StudioState;
  invalidate: () => void;
  notify: (m: string) => void;
  askConfirm: (c: ConfirmState) => void;
}) {
  const [avifOk, setAvifOk] = useState<boolean | null>(null);
  useEffect(() => { void browserSupportsAvif().then(setAvifOk); }, []);
  const [projectName, setProjectName] = useState(data.projectName);
  const [projectError, setProjectError] = useState("");
  const rename = useMutation({
    mutationFn: () => api.renameProject({ name: projectName.trim() }),
    onSuccess: (res) => { notify(res.message); invalidate(); },
    onError: (e) => notify(`Gagal mengganti nama project: ${String(e)}`),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3 border-b border-[var(--border)] pb-5">
        <span className="mr-auto">
          <p className="eyebrow">Konfigurasi Sistem</p>
          <h1 className="page-title mt-1.5">Pengaturan</h1>
          <p className="mt-1.5 text-[15px] text-[var(--dim)]">
            Kelola kunci API BYOK, batas pemakaian harian, pencadangan lokal, serta diagnostik sistem Vektu.
          </p>
        </span>
        <span className="mono rounded border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-[13px] text-[var(--dim)]">
          Workspace: Lokal · {data.projectName}
        </span>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <ProviderSettings invalidate={invalidate} notify={notify} askConfirm={askConfirm} />
          <SpendLimitsSettings invalidate={invalidate} notify={notify} />
          <AuditPanel />
        </div>
        <div className="min-w-0 space-y-4">
          <BackupPanel invalidate={invalidate} notify={notify} askConfirm={askConfirm} />
          <SelfTestPanel invalidate={invalidate} notify={notify} />
        </div>
      </div>

      <section aria-label="Project" className="panel">
        <h2 className="section-title">Project</h2>
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!projectName.trim()) { setProjectError("Nama project wajib diisi."); return; }
            setProjectError("");
            rename.mutate();
          }}
        >
          <div className="min-w-56 flex-1">
            <Field label="Nama project tunggal">
              <input {...FIELDS.renameProject.name} className={inputCls} value={projectName} onChange={(e) => setProjectName(e.target.value)} />
            </Field>
          </div>
          <button type="submit" className={primaryCls} disabled={rename.isPending}>Simpan nama</button>
          {projectError && <p role="alert" className="w-full text-sm font-medium text-[var(--err)]">{projectError}</p>}
        </form>
      </section>

      <section aria-label="Status milestone" className="panel">
        <h2 className="section-title">Status milestone (dokumen v3)</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-xs text-[var(--dim)]">
                <th className="py-2 pr-3">Milestone</th><th className="py-2 pr-3">Isi</th><th className="py-2">Status di aplikasi ini</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-[var(--border)] align-top">
                <td className="py-2 pr-3 font-semibold">M1 — Usable (v0.1)</td>
                <td className="py-2 pr-3 text-[var(--dim)]">Library + ingest + lint + playground + paket react/vue/static/iconify + rilis/changelog</td>
                <td className="py-2"><Badge tone="ok">aktif</Badge></td>
              </tr>
              <tr className="border-b border-[var(--border)] align-top">
                <td className="py-2 pr-3 font-semibold">M2 — Images &amp; Angular (v0.2)</td>
                <td className="py-2 pr-3 text-[var(--dim)]">Angular registry + Svelte + Web Components; pipeline gambar: ingest/varian, analyzer, slicing grid+auto-detect, hapus latar, vectorize, paket images</td>
                <td className="py-2"><Badge tone="ok">aktif</Badge></td>
              </tr>
              <tr className="align-top">
                <td className="py-2 pr-3 font-semibold">M3 — AI &amp; Release (v1.0)</td>
                <td className="py-2 pr-3 text-[var(--dim)]">Generate AI BYOK (SVG, set ikon, gambar ulang dari referensi eksperimen, analisis vision), preset gaya, spend guard, backup/restore, audit log, uji mandiri</td>
                <td className="py-2"><Badge tone="ok">aktif</Badge></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-sm text-[var(--dim)]">
          Non-goals eksplisit dokumen (PRODUCT_VISION §7, ADR-019): 3D, animasi timeline, editor vektor penuh,
          marketplace, dan kolaborasi real-time — tidak dibuat di aplikasi ini. Versi standalone
          Vektu berjalan local-first di browser (Vite + React + TypeScript, data di IndexedDB),
          tanpa server, akun, atau sinkronisasi. Backup/restore JSON tersedia di bawah (tanpa API key).
        </p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-[var(--dim)]">
          <li>Codegen ESM saja; CJS belum dibuat karena spike S1 dokumen belum jalan ("CJS bila lolos spike").</li>
          <li>Verifikasi tree-shaking berupa pemeriksaan struktur (satu modul per ikon + sideEffects terdeklarasi), bukan bundler test.</li>
          <li>Token npm tidak disimpan; publish lewat unduhan ZIP atau templat CI milikmu.</li>
          <li>Koleksi bawaan (Contoh, Soft Duotone, Bauhaus, Hand-Drawn, Blueprint, Pixel Retro, Kawaii Sticker) berisi ikon orisinal berlisensi MIT untuk mencoba alur; boleh dihapus.</li>
        </ul>
        <h3 className="mt-5 font-bold">Catatan pipeline gambar (M2)</h3>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-[var(--dim)]">
          <li>Pemrosesan gambar berjalan di <strong>browser</strong> (Canvas decode/encode + algoritma piksel in-browser) sebagai job berstatus/progres — bukan sharp/resvg/vtracer server. Tracer vectorize adalah implementasi in-browser (kuantisasi + kontur marching-squares).</li>
          <li>Angular memakai pola <strong>registry</strong> (kandidat 1 ADR-013): komponen standalone {"<prefix-icon name=…>"} + provideIcons eksplisit. Keluarannya source TypeScript siap pakai, <strong>bukan</strong> hasil ng-packagr terverifikasi; consumer test Angular tidak dijalankan di sini.</li>
          <li>AVIF hanya dihasilkan bila browser benar-benar mendukung encode. Browser ini: {avifOk === null ? "memeriksa…" : avifOk ? "mendukung encode AVIF" : "tidak mendukung encode AVIF (capability tidak tersedia, tidak ada file palsu)"}.</li>
          <li>Data gambar persisten di IndexedDB browser dengan batas jujur: maks 10 MB/file, 8192px/sisi, 40 megapiksel, total simpan 14 MB per aset (original + varian).</li>
          <li>Contoh M2 bawaan: <code>contoh-sheet-3x3</code> (source-sheet prosedural) dan <code>contoh-gambar-flat</code>, berlabel Contoh, lisensi MIT, boleh dihapus dan tidak dibuat ulang.</li>
          <li>Angular untuk paket images menyusul sesuai dokumen; wrapper images saat ini React + Vue.</li>
        </ul>
        <h3 className="mt-5 font-bold">Catatan AI BYOK standalone (batasan diketahui v1.0)</h3>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-[var(--dim)]">
          <li>AI BYOK: key hanya di IndexedDB browser ini, tidak masuk log/audit/backup, dan panggilan berjalan langsung dari browser ke provider (provider harus mengizinkan CORS). Enkripsi at-rest tidak tersedia — tidak diklaim ada.</li>
          <li>Validasi base URL menolak http/localhost/IP privat-link-local-metadata/kredensial URL dan panggilan tidak mengikuti redirect.</li>
          <li>Provider nyata belum teruji tanpa key milikmu; alur penuh teruji dengan provider Mock berlabel jelas (simulasi lokal, bukan AI sungguhan, bukan fallback).</li>
          <li>Gambar ulang dari referensi adalah eksperimen (spike S3 belum jalan): kualitas tidak terjamin, hasil tetap draf berlineage yang harus ditinjau.</li>
          <li>Tidak ada auth/sinkronisasi multi-perangkat: data hanya di browser ini. Yang bisa diverifikasi di sini: backup/restore, audit log, dan halaman Uji mandiri di bawah.</li>
          <li>Job AI berjalan sinkron per permintaan di browser; batch dibatasi 50 nama dan spend guard per job.</li>
        </ul>
      </section>

      <section aria-label="Log job" className="panel">
        <h2 className="section-title">Log job (impor, slicing, hapus latar, vectorize, build)</h2>
        {data.jobs.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">Belum ada job.</p>
        ) : (
          <ul className="mt-3 space-y-3 text-sm">
            {data.jobs.map((j) => (
              <li key={j.id} className="rounded-lg border border-[var(--border)] p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={j.status === "succeeded" ? "ok" : "err"}>
                    {j.status === "succeeded" ? "berhasil" : "gagal"}
                  </Badge>
                  <span className="font-semibold">{j.type}</span>
                  <span className="text-xs text-[var(--dim)]">{new Date(j.createdAt).toLocaleString("id-ID")}</span>
                </div>
                <p className="mt-1 text-[var(--dim)]">{j.result || j.error}</p>
                <ol className="mt-1 space-y-0.5 text-xs text-[var(--dim)]">
                  {j.stages.map((s, idx) => (
                    <li key={idx}>{s.stage}: {s.status} — {s.detail}</li>
                  ))}
                </ol>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
