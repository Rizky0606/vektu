// Lapisan penyimpanan lokal Glyffa (standalone, local-first).
//
// Di versi Space, logika yang sama berjalan sebagai server actions di atas
// SQLite (Drizzle). Di sini actions.ts yang sama persis berjalan di browser:
// `defineAction` hanya membungkus definisi, dan `ctx.db()` mengembalikan
// shim query-builder kecil (select/insert/update/delete + where eq +
// orderBy asc/desc + limit) di atas tabel baris JSON yang dipersist ke
// IndexedDB. Seluruh data — termasuk API key BYOK yang diisi pengguna —
// hanya hidup di browser pengguna; tidak ada server Glyffa.

import { z } from "zod";

export interface Column {
  __col: string;
}

export interface Table {
  __table: string;
}

type TableOf<C extends string> = Table & Record<C, Column>;

function table<C extends string>(name: string, columns: readonly C[]): TableOf<C> {
  const t: Record<string, Column | string> = { __table: name };
  for (const c of columns) t[c] = { __col: c };
  return t as TableOf<C>;
}

/** Deskriptor tabel yang sama dengan skema Space (baris = JSON + kolom indeks). */
export const schema = {
  settings: table("settings", ["id", "json"]),
  collections: table("collections", ["id", "json", "createdAt"]),
  icons: table("icons", [
    "id", "collectionId", "name", "canonicalHash", "deletedAt", "json", "updatedAt",
  ]),
  iconVersions: table("iconVersions", ["id", "iconId", "revision", "json", "createdAt"]),
  packages: table("packages", ["id", "json", "createdAt"]),
  releases: table("releases", ["id", "packageId", "version", "json", "createdAt"]),
  images: table("images", [
    "id", "name", "kind", "deletedAt", "json", "createdAt", "updatedAt",
  ]),
  jobs: table("jobs", ["id", "type", "status", "json", "createdAt"]),
  aiProviders: table("aiProviders", ["id", "json", "createdAt"]),
  aiPresets: table("aiPresets", ["id", "json", "createdAt"]),
  aiUsage: table("aiUsage", ["id", "providerId", "dayKey", "json", "createdAt"]),
  auditLog: table("auditLog", ["id", "json", "createdAt"]),
};

export type Row = { json: string; [key: string]: unknown };
export type Store = Record<string, Row[]>;

interface Condition {
  col: string;
  value: unknown;
}
interface Ordering {
  col: string;
  dir: 1 | -1;
}

export function eq(column: Column, value: unknown): Condition {
  return { col: column.__col, value };
}
export function asc(column: Column): Ordering {
  return { col: column.__col, dir: 1 };
}
export function desc(column: Column): Ordering {
  return { col: column.__col, dir: -1 };
}

// ---------- Persistensi IndexedDB (schema v2 dengan store per entitas) ----------

const IDB_NAME = "glyffa";
const IDB_VERSION = 4;
const LEGACY_STORE = "kv";
const LEGACY_KEY = "db-v1";
const META_STORE = "meta";
const IMAGE_PAYLOAD_STORE = "imagePayloads";
const ENTITY_STORES = Object.keys(schema);
const INDEXES: Record<string, string[]> = {
  collections: ["createdAt"],
  icons: ["collectionId", "name", "canonicalHash", "deletedAt", "updatedAt"],
  iconVersions: ["iconId", "revision", "createdAt"],
  packages: ["collectionId", "createdAt"],
  releases: ["packageId", "version", "createdAt"],
  images: ["name", "nameId", "kind", "deletedAt", "createdAt", "updatedAt"],
  jobs: ["type", "status", "createdAt"],
  aiProviders: ["createdAt"],
  aiPresets: ["createdAt"],
  aiUsage: ["providerId", "dayKey", "createdAt"],
  auditLog: ["createdAt"],
};

let storePromise: Promise<Store> | null = null;
let cachedStore: Store | null = null;
let mutationChain: Promise<void> = Promise.resolve();

export type StorageState = "checking" | "available" | "unavailable" | "read-failure" | "write-failure" | "migration-failure";
export interface StorageStatus {
  state: StorageState;
  message: string;
}
let storageStatus: StorageStatus = { state: "checking", message: "Memeriksa penyimpanan lokal…" };
const storageListeners = new Set<(status: StorageStatus) => void>();

function setStorageStatus(state: StorageState, message: string): void {
  storageStatus = { state, message };
  for (const listener of storageListeners) listener(storageStatus);
}

export function getStorageStatus(): StorageStatus {
  return storageStatus;
}

export function subscribeStorageStatus(listener: (status: StorageStatus) => void): () => void {
  storageListeners.add(listener);
  listener(storageStatus);
  return () => storageListeners.delete(listener);
}

async function idbOpen(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    let settled = false;
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(LEGACY_STORE)) db.createObjectStore(LEGACY_STORE);
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
      for (const name of ENTITY_STORES) {
        const store = db.objectStoreNames.contains(name)
          ? req.transaction!.objectStore(name)
          : db.createObjectStore(name, { keyPath: "id" });
        for (const field of INDEXES[name] ?? []) {
          if (!store.indexNames.contains(field)) {
            if (field === "nameId") store.createIndex(field, ["name", "id"], { unique: false });
            else store.createIndex(field, field, { unique: false });
          }
        }
      }
      const payloadStore = db.objectStoreNames.contains(IMAGE_PAYLOAD_STORE)
        ? req.transaction!.objectStore(IMAGE_PAYLOAD_STORE)
        : db.createObjectStore(IMAGE_PAYLOAD_STORE, { keyPath: "id" });
      if (!payloadStore.indexNames.contains("imageId")) payloadStore.createIndex("imageId", "imageId", { unique: false });
      if (!payloadStore.indexNames.contains("imageIdKind")) payloadStore.createIndex("imageIdKind", ["imageId", "kind"], { unique: false });
    };
    req.onsuccess = () => {
      if (settled) { req.result.close(); return; }
      settled = true;
      resolve(req.result);
    };
    req.onerror = () => {
      if (settled) return;
      settled = true;
      reject(req.error ?? new Error("IndexedDB open failed"));
    };
    req.onblocked = () => {
      if (settled) return;
      settled = true;
      reject(new Error("IndexedDB open blocked"));
    };
  });
}

interface MigrationProgress { status: "copying" | "complete"; entity: number; offset: number }
export type ImagePayload = { id: string; imageId: string; kind: string; position: number; dataUrl: string; format: string; width: number; height: number; bytes: number };
export interface ImagePageCursor { name: string; id: string }
export interface ImagePage { rows: Row[]; next: ImagePageCursor | null; total: number }
const MIGRATION_KEY = "v2-migration";
const MIGRATION_BATCH = 100;

function txDone(tx: IDBTransaction): Promise<void> {
  let resolve: () => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
  tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  return promise;
}

function getRequest<T>(request: IDBRequest<T>): Promise<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  return promise;
}

async function readStore<T>(db: IDBDatabase, storeName: string, key: IDBValidKey): Promise<T | undefined> {
  const tx = db.transaction(storeName, "readonly");
  const done = txDone(tx);
  const value = await getRequest(tx.objectStore(storeName).get(key));
  await done;
  return value as T | undefined;
}

async function getAll<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  const tx = db.transaction(storeName, "readonly");
  const done = txDone(tx);
  const values = await getRequest(tx.objectStore(storeName).getAll());
  await done;
  return values as T[];
}

let imagePayloadReadMetrics = { requests: 0, rows: 0, bytes: 0 };
export function resetImagePayloadReadMetrics(): void {
  imagePayloadReadMetrics = { requests: 0, rows: 0, bytes: 0 };
}
export function getImagePayloadReadMetrics(): Readonly<typeof imagePayloadReadMetrics> {
  return { ...imagePayloadReadMetrics };
}

export async function readImagePage(limit: number, after: ImagePageCursor | null = null): Promise<ImagePage> {
  const db = await idbOpen();
  try {
    const tx = db.transaction("images", "readonly");
    const done = txDone(tx);
    const index = tx.objectStore("images").index("nameId");
    const range = after ? IDBKeyRange.lowerBound([after.name, after.id], true) : undefined;
    let resolveRows!: (rows: Row[]) => void;
    let rejectRows!: (error: unknown) => void;
    const rowsPromise = new Promise<Row[]>((resolve, reject) => { resolveRows = resolve; rejectRows = reject; });
    const result: Row[] = [];
    const request = index.openCursor(range);
    request.onerror = () => rejectRows(request.error ?? new Error("Image cursor read failed"));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor || result.length > limit) { resolveRows(result); return; }
      result.push({ ...(cursor.value as Row) });
      if (result.length > limit) { resolveRows(result); return; }
      cursor.continue();
    };
    const [total, rows] = await Promise.all([getRequest(index.count()), rowsPromise]);
    await done;
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const last = pageRows.at(-1);
    return { rows: pageRows, next: hasMore && last ? { name: String(last["name"]), id: String(last["id"]) } : null, total };
  } finally { db.close(); }
}

export interface ImageMetadataCounts {
  total: number;
  deleted: number;
  byKind: Record<string, number>;
  activeByKind: Record<string, number>;
  deletedByKind: Record<string, number>;
}

export async function readImageMetadataCounts(): Promise<ImageMetadataCounts> {
  const db = await idbOpen();
  try {
    const tx = db.transaction("images", "readonly");
    const done = txDone(tx);
    const byKind: Record<string, number> = {};
    const activeByKind: Record<string, number> = {};
    const deletedByKind: Record<string, number> = {};
    const counts = new Promise<{ total: number; deleted: number }>((resolve, reject) => {
      let total = 0;
      let deleted = 0;
      const request = tx.objectStore("images").index("kind").openCursor();
      request.onerror = () => reject(request.error ?? new Error("Image metadata count read failed"));
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) { resolve({ total, deleted }); return; }
        total++;
        const kind = String(cursor.key);
        byKind[kind] = (byKind[kind] ?? 0) + 1;
        if ((cursor.value as Row)["deletedAt"] !== null) {
          deleted++;
          deletedByKind[kind] = (deletedByKind[kind] ?? 0) + 1;
        } else {
          activeByKind[kind] = (activeByKind[kind] ?? 0) + 1;
        }
        cursor.continue();
      };
    });
    const result = await counts;
    await done;
    return { ...result, byKind, activeByKind, deletedByKind };
  } finally { db.close(); }
}

export async function readImagePayloads(imageId: string, kinds?: string[]): Promise<ImagePayload[]> {
  const db = await idbOpen();
  try {
    const tx = db.transaction(IMAGE_PAYLOAD_STORE, "readonly");
    const done = txDone(tx);
    imagePayloadReadMetrics.requests++;
    const store = tx.objectStore(IMAGE_PAYLOAD_STORE);
    const rows = kinds?.length
      ? await Promise.all(kinds.map((kind) => getRequest(store.index("imageIdKind").getAll(IDBKeyRange.only([imageId, kind])))))
          .then((groups) => groups.flat()) as ImagePayload[]
      : await getRequest(store.index("imageId").getAll(imageId)) as ImagePayload[];
    await done;
    const selected = rows.sort((a, b) => a.position - b.position);
    imagePayloadReadMetrics.rows += rows.length;
    imagePayloadReadMetrics.bytes += rows.reduce((sum, row) => sum + row.dataUrl.length, 0);
    return selected;
  } finally { db.close(); }
}

class MigrationError extends Error {}

function migrationError(detail: unknown): Error {
  const reason = detail instanceof Error ? detail.message : String(detail);
  setStorageStatus("migration-failure", `Migrasi penyimpanan gagal; sumber lama tetap aman dan akan dicoba lagi. (${reason})`);
  return new MigrationError(`Migrasi penyimpanan gagal: ${reason}`, { cause: detail });
}

function parseRowJson(row: Row, tableName: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(row.json); } catch { throw new Error(`${tableName}: JSON tidak valid`); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${tableName}: record tidak valid`);
  return value as Record<string, unknown>;
}

function makeImageParts(row: Row): { metadata: Row; payloads: ImagePayload[] } {
  const image = parseRowJson(row, "images");
  if (typeof image.id !== "string" || image.id !== row.id || !Array.isArray(image.variants)) {
    throw new Error("images: id atau daftar variants tidak valid");
  }
  const imageId = image.id;
  const variants = image.variants as Record<string, unknown>[];
  const seen = new Set<string>();
  const payloads = variants.flatMap((variant, position) => {
    const kind = variant.kind;
    if (typeof kind !== "string" || seen.has(kind)) throw new Error(`images/${row.id}: asosiasi varian tidak valid`);
    seen.add(kind);
    if (typeof variant.dataUrl !== "string") return [];
    return [{
      id: JSON.stringify([imageId, kind]), imageId, kind, position,
      dataUrl: variant.dataUrl,
      format: typeof variant.format === "string" ? variant.format : "",
      width: Number(variant.width) || 0, height: Number(variant.height) || 0, bytes: Number(variant.bytes) || 0,
    }];
  });
  image.variants = variants.map(({ kind, format, width, height, bytes }) => ({ kind, format, width, height, bytes }));
  return { metadata: { ...row, json: JSON.stringify(image) }, payloads };
}

function sourceRows(store: Store, tableName: string): Row[] {
  return store[tableName] ?? [];
}

function validateLegacyRelations(store: Store): void {
  const ids = (tableName: string): Set<string> => new Set((store[tableName] ?? []).map((row) => {
    if ((typeof row.id !== "string" && typeof row.id !== "number") || row.id === "") {
      throw new Error(`${tableName}: ID tidak valid`);
    }
    return String(row.id);
  }));
  const collections = ids("collections"), icons = ids("icons"), packages = ids("packages");
  for (const tableName of ENTITY_STORES) {
    const records = store[tableName] ?? [];
    if (records.some((row) => (typeof row.id !== "string" && typeof row.id !== "number") || row.id === "")) throw new Error(`${tableName}: ID tidak valid`);
    if (new Set(records.map((row) => `${typeof row.id}:${String(row.id)}`)).size !== records.length) throw new Error(`${tableName}: ID duplikat`);
    for (const row of records) {
      const parsed = parseRowJson(row, tableName);
      if (parsed.id !== undefined && String(parsed.id) !== String(row.id)) throw new Error(`${tableName}: ID JSON tidak cocok`);
    }
  }
  const requireRef = (ok: boolean, what: string) => { if (!ok) throw new Error(`Relasi ${what} tidak valid`); };
  for (const row of store.icons ?? []) {
    const icon = parseRowJson(row, "icons");
    requireRef(collections.has(String(icon.collectionId)), "icons.collectionId");
    // sourceAssetId is provenance, not a foreign key: permanent asset deletion does not rewrite lineage.
  }
  for (const row of store.iconVersions ?? []) requireRef(icons.has(String(parseRowJson(row, "iconVersions").iconId)), "iconVersions.iconId");
  for (const row of store.packages ?? []) {
    const pkg = parseRowJson(row, "packages");
    if (pkg.kind !== "images") requireRef(collections.has(String(pkg.collectionId)), "packages.collectionId");
    // Image-package asset IDs can outlive permanently deleted assets; retain historical package records.
  }
  // aiUsage.providerId is historical attribution; deleting a provider leaves its usage records intact.
  for (const row of store.releases ?? []) requireRef(packages.has(String(parseRowJson(row, "releases").packageId)), "releases.packageId");
  // Image sourceAssetId is provenance, not a foreign key; it survives source deletion.
}

async function migrateV1(db: IDBDatabase): Promise<void> {
  const meta = await readStore<{ status: string }>(db, META_STORE, MIGRATION_KEY);
  if (meta?.status === "complete") return;
  const legacy = await readStore<Store>(db, LEGACY_STORE, LEGACY_KEY);
  const source = legacy ?? {};
  let verificationStarted = false;
  try {
    validateLegacyRelations(source);
    let progress: MigrationProgress = await readStore<MigrationProgress>(db, META_STORE, MIGRATION_KEY)
      ?? { status: "copying", entity: 0, offset: 0 };
    if (progress.status !== "copying") progress = { status: "copying", entity: 0, offset: 0 };
    while (progress.entity < ENTITY_STORES.length) {
      const tx = db.transaction([...ENTITY_STORES, IMAGE_PAYLOAD_STORE, META_STORE], "readwrite");
      const done = txDone(tx);
      const read = tx.objectStore(META_STORE).get(MIGRATION_KEY);
      let next: MigrationProgress = progress;
      let schedulingError: unknown;
      read.onsuccess = () => {
        const latest = read.result as MigrationProgress | undefined;
        if (latest?.status === "complete") {
          next = { status: "complete", entity: ENTITY_STORES.length, offset: 0 };
          return;
        }
        const active: MigrationProgress = latest?.status === "copying" ? latest : progress;
        if (active.entity >= ENTITY_STORES.length) {
          next = active;
          return;
        }
        const tableName = ENTITY_STORES[active.entity]!;
        const rows = sourceRows(source, tableName);
        const end = Math.min(rows.length, active.offset + MIGRATION_BATCH);
        const target = tx.objectStore(tableName);
        const payloadTarget = tx.objectStore(IMAGE_PAYLOAD_STORE);
        try {
          for (let index = active.offset; index < end; index++) {
            const row = rows[index]!;
            if (tableName === "images") {
              const parts = makeImageParts(row);
              target.put(parts.metadata);
              for (const payload of parts.payloads) payloadTarget.put(payload);
            } else target.put(row);
          }
          next = end >= rows.length
            ? { status: "copying", entity: active.entity + 1, offset: 0 }
            : { status: "copying", entity: active.entity, offset: end };
          tx.objectStore(META_STORE).put(next, MIGRATION_KEY);
        } catch (error) {
          schedulingError = error;
          try { tx.abort(); } catch { /* Transaction already completed or aborted. */ }
        }
      };
      try { await done; } catch (error) {
        throw schedulingError ?? error;
      }
      progress = next;
    }
    verificationStarted = true;
    const counts = await Promise.all(ENTITY_STORES.map(async (name) => [name, await getAll<Row>(db, name)] as const));
    for (const [name, rows] of counts) {
      if (rows.length !== sourceRows(source, name).length) throw new Error(`${name}: jumlah hasil migrasi tidak cocok`);
      const rowKey = (id: unknown) => `${typeof id}:${String(id)}`;
      const sourceMap = new Map(sourceRows(source, name).map((row) => [rowKey(row.id), row]));
      if (new Set(rows.map((row) => rowKey(row.id))).size !== sourceMap.size) throw new Error(`${name}: ID hasil migrasi tidak cocok`);
      for (const row of rows) {
        const original = sourceMap.get(rowKey(row.id));
        if (!original) throw new Error(`${name}: ID hasil migrasi tidak cocok`);
        if (name === "images") {
          const expected = makeImageParts(original).metadata;
          if (JSON.stringify(expected) !== JSON.stringify(row)) throw new Error(`images/${row.id}: metadata hasil migrasi tidak cocok`);
        } else if (JSON.stringify(original) !== JSON.stringify(row)) throw new Error(`${name}/${row.id}: data hasil migrasi tidak cocok`);
      }
    }
    const payloads = await getAll<ImagePayload>(db, IMAGE_PAYLOAD_STORE);
    const expectedPayloads = (source.images ?? []).flatMap((row) => makeImageParts(row).payloads);
    if (payloads.length !== expectedPayloads.length) throw new Error("images: jumlah varian hasil migrasi tidak cocok");
    const payloadMap = new Map(payloads.map((payload) => [payload.id, payload]));
    for (const expected of expectedPayloads) {
      const actual = payloadMap.get(expected.id);
      if (!actual || actual.imageId !== expected.imageId || actual.kind !== expected.kind || actual.position !== expected.position ||
          actual.dataUrl !== expected.dataUrl || actual.format !== expected.format || actual.width !== expected.width ||
          actual.height !== expected.height || actual.bytes !== expected.bytes) {
        throw new Error(`images: payload varian ${expected.id} tidak cocok`);
      }
    }
    const verifyStore: Store = Object.fromEntries(counts);
    validateLegacyRelations(verifyStore);
    const completeTx = db.transaction(META_STORE, "readwrite");
    completeTx.objectStore(META_STORE).put({ status: "complete" }, MIGRATION_KEY);
    await txDone(completeTx);
  } catch (error) {
    if (verificationStarted) {
      const resetTx = db.transaction([...ENTITY_STORES, IMAGE_PAYLOAD_STORE, META_STORE], "readwrite");
      for (const name of ENTITY_STORES) resetTx.objectStore(name).clear();
      resetTx.objectStore(IMAGE_PAYLOAD_STORE).clear();
      resetTx.objectStore(META_STORE).put({ status: "copying", entity: 0, offset: 0 }, MIGRATION_KEY);
      try { await txDone(resetTx); } catch { /* The v1 source remains authoritative. */ }
    }
    throw migrationError(error);
  }
}

async function readLogicalStore(db: IDBDatabase): Promise<Store> {
  const logical: Store = {};
  for (const tableName of ENTITY_STORES) logical[tableName] = await getAll<Row>(db, tableName);
  return logical;
}

async function writeLogicalStore(db: IDBDatabase, previous: Store, next: Store, changed: string[]): Promise<void> {
  if (changed.length === 0) return;
  const names = changed.includes("images") ? [...changed, IMAGE_PAYLOAD_STORE] : changed;
  const tx = db.transaction(names, "readwrite");
  const done = txDone(tx);
  try {
    for (const tableName of changed) {
      const target = tx.objectStore(tableName);
      const oldRows = new Map((previous[tableName] ?? []).map((row) => [String(row.id), row]));
      const newRows = new Map((next[tableName] ?? []).map((row) => [String(row.id), row]));
      for (const [id, oldRow] of oldRows) {
        const newRow = newRows.get(id);
        if (!newRow) target.delete(oldRow.id as IDBValidKey);
        else if (JSON.stringify(oldRow) !== JSON.stringify(newRow)) {
          target.put(tableName === "images" ? makeImageParts(newRow).metadata : newRow);
        }
      }
      for (const [id, row] of newRows) {
        if (!oldRows.has(id)) target.put(tableName === "images" ? makeImageParts(row).metadata : row);
      }
      if (tableName === "images") {
        const payloadTarget = tx.objectStore(IMAGE_PAYLOAD_STORE);
        for (const [id, oldRow] of oldRows) {
          const newRow = newRows.get(id);
          const changed = !newRow || JSON.stringify(oldRow) !== JSON.stringify(newRow);
          const newImage = newRow ? parseRowJson(newRow, "images") : null;
          const variants = newImage?.["variants"];
          const carriesPayloads = Array.isArray(variants) && variants.every((variant) =>
            typeof variant === "object" && variant !== null && typeof (variant as Record<string, unknown>)["dataUrl"] === "string");
          if (changed && (!newRow || carriesPayloads)) {
            const request = payloadTarget.index("imageId").openCursor(IDBKeyRange.only(id));
            request.onsuccess = () => {
              const cursor = request.result;
              if (cursor) { cursor.delete(); cursor.continue(); }
            };
          }
          if (changed && newRow && carriesPayloads) {
            for (const payload of makeImageParts(newRow).payloads) payloadTarget.put(payload);
          }
        }
        for (const [id, row] of newRows) {
          const image = parseRowJson(row, "images");
          const variants = image["variants"];
          if (!oldRows.has(id) && Array.isArray(variants) && variants.every((variant) =>
            typeof variant === "object" && variant !== null && typeof (variant as Record<string, unknown>)["dataUrl"] === "string")) {
            for (const payload of makeImageParts(row).payloads) payloadTarget.put(payload);
          }
        }
      }
    }
  } catch (error) {
    tx.abort();
    try { await done; } catch { /* The original scheduling error is more useful. */ }
    throw error;
  }
  await done;
}
function storageError(state: StorageState, detail: unknown): Error {
  const reason = detail instanceof Error ? detail.message : String(detail);
  const message = state === "unavailable"
    ? "IndexedDB tidak tersedia. Data Glyffa tidak dapat dimuat atau disimpan di perangkat ini."
    : state === "read-failure"
      ? `Data Glyffa tidak dapat dibaca dari IndexedDB. Tidak ada perubahan yang disimpan. (${reason})`
      : state === "migration-failure"
        ? `Migrasi penyimpanan gagal; sumber lama tetap aman. (${reason})`
        : `Data Glyffa tidak dapat disimpan ke IndexedDB. Perubahan belum tersimpan. (${reason})`;
  setStorageStatus(state, message);
  return new Error(message, { cause: detail });
}

function cloneStore(store: Store): Store {
  return JSON.parse(JSON.stringify(store)) as Store;
}

function loadStore(): Promise<Store> {
  if (cachedStore) return Promise.resolve(cachedStore);
  if (!storePromise) {
    storePromise = (async () => {
      if (typeof indexedDB === "undefined") throw storageError("unavailable", "IndexedDB API tidak ada");
      let db: IDBDatabase;
      try { db = await idbOpen(); }
      catch (error) { throw storageError("unavailable", error); }
      try {
        try {
          await migrateV1(db);
        } catch (error) {
          if (error instanceof MigrationError) throw error;
          throw storageError("read-failure", error);
        }
        const loaded = await readLogicalStore(db);
        cachedStore = loaded;
        setStorageStatus("available", "Penyimpanan lokal versi 2 tersedia; data gambar tersimpan terpisah.");
        return loaded;
      } catch (error) {
        if (error instanceof MigrationError || storageStatus.state === "read-failure") throw error;
        throw storageError("read-failure", error);
      } finally { db.close(); }
    })().catch((error: unknown) => {
      storePromise = null;
      throw error;
    });
  }
  return storePromise;
}

async function commitStore(previous: Store, next: Store, changed: string[] = ENTITY_STORES): Promise<void> {
  const db = await idbOpen();
  try {
    await writeLogicalStore(db, previous, next, changed);
    const canonical = cloneStore(next);
    canonical.images = (canonical.images ?? []).map((row) => makeImageParts(row).metadata);
    cachedStore = canonical;
    setStorageStatus("available", "Penyimpanan lokal tersimpan di perangkat ini.");
  } catch (error) {
    throw storageError("write-failure", error);
  } finally { db.close(); }
}

function enqueueStoreChange(tableName: string, change: (store: Store) => void): Promise<void> {
  const operation = mutationChain.then(async () => {
    const current = await loadStore();
    const next = cloneStore(current);
    change(next);
    await commitStore(current, next, [tableName]);
  });
  mutationChain = operation.then(() => undefined, () => undefined);
  return operation;
}

// ---------- Query builder shim ----------

function rowsOf(store: Store, t: Table): Row[] {
  return (store[t.__table] ??= []);
}

class SelectQuery implements PromiseLike<Row[]> {
  private condition: Condition | null = null;
  private orderings: Ordering[] = [];
  private limitN: number | null = null;
  constructor(private t: Table) {}
  where(condition: Condition): this {
    this.condition = condition;
    return this;
  }
  orderBy(...orderings: Ordering[]): this {
    this.orderings = orderings;
    return this;
  }
  limit(n: number): this {
    this.limitN = n;
    return this;
  }
  private async run(): Promise<Row[]> {
    const store = await loadStore();
    let rows = (store[this.t.__table] ?? []).slice();
    if (this.condition) {
      const { col, value } = this.condition;
      rows = rows.filter((r) => r[col] === value);
    }
    for (const { col, dir } of [...this.orderings].reverse()) {
      rows.sort((a, b) => {
        const av = a[col];
        const bv = b[col];
        if (av === bv) return 0;
        if (av === null || av === undefined) return -dir;
        if (bv === null || bv === undefined) return dir;
        return (av < bv ? -1 : 1) * dir;
      });
    }
    if (this.limitN !== null) rows = rows.slice(0, this.limitN);
    return rows.map((r) => ({ ...r }));
  }
  then<TResult1 = Row[], TResult2 = never>(
    onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.run().then(onfulfilled, onrejected);
  }
}

class Mutation implements PromiseLike<void> {
  constructor(private tableName: string, private runFn: (store: Store) => void) {}
  private run(): Promise<void> {
    return enqueueStoreChange(this.tableName, this.runFn);
  }
  then<TResult1 = void, TResult2 = never>(
    onfulfilled?: ((value: void) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.run().then(onfulfilled, onrejected);
  }
}

export interface LocalDb {
  select(): { from(t: Table): SelectQuery };
  insert(t: Table): { values(v: Record<string, unknown>): Mutation };
  update(t: Table): {
    set(v: Record<string, unknown>): { where(c: Condition): Mutation };
  };
  delete(t: Table): Mutation & { where(c: Condition): Mutation };
}

const localDb: LocalDb = {
  select: () => ({ from: (t) => new SelectQuery(t) }),
  insert: (t) => ({
    values: (v) => new Mutation(t.__table, (store) => {
      rowsOf(store, t).push({ ...(v as Row) });
    }),
  }),
  update: (t) => ({
    set: (v) => ({
      where: (c) => new Mutation(t.__table, (store) => {
        for (const row of rowsOf(store, t)) {
          if (row[c.col] === c.value) Object.assign(row, v);
        }
      }),
    }),
  }),
  delete: (t) => {
    const all = new Mutation(t.__table, (store) => {
      store[t.__table] = [];
    }) as Mutation & { where(c: Condition): Mutation };
    all.where = (c) => new Mutation(t.__table, (store) => {
      store[t.__table] = rowsOf(store, t).filter((r) => r[c.col] !== c.value);
    });
    return all;
  },
};

// ---------- defineAction + Ctx (pengganti SDK Space) ----------

export interface Ctx {
  db<T = unknown>(_phantom?: T): LocalDb;
  invalidateQueries(): void;
}

let invalidateHook: (() => void) | null = null;
/** Didaftarkan main.tsx agar ctx.invalidateQueries() menyegarkan React Query. */
export function setInvalidateHook(fn: () => void): void {
  invalidateHook = fn;
}

export function makeCtx(): Ctx {
  return {
    db: () => localDb,
    invalidateQueries: () => invalidateHook?.(),
  };
}

export interface ActionDef<Req extends z.ZodTypeAny, Res extends z.ZodTypeAny> {
  description: string;
  request: Req;
  response: Res;
  handler: (ctx: Ctx, args: z.infer<Req>) => Promise<unknown>;
}

export function defineAction<Req extends z.ZodTypeAny, Res extends z.ZodTypeAny>(
  def: ActionDef<Req, Res>,
): ActionDef<Req, Res> {
  return def;
}

export type ActionsModule = Record<string, ActionDef<z.ZodTypeAny, z.ZodTypeAny>>;

export { z };

export function replaceStoreAtomically(stageStore: (current: Store) => Store): Promise<void> {
  const operation = mutationChain.then(async () => {
    const current = cloneStore(await loadStore());
    const next = cloneStore(stageStore(current));
    await commitStore(current, next);
  });
  mutationChain = operation.then(() => undefined, () => undefined);
  return operation;
}
