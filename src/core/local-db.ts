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
type Store = Record<string, Row[]>;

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

// ---------- Persistensi IndexedDB (satu dokumen store) ----------

const IDB_NAME = "glyffa";
const IDB_STORE = "kv";
const IDB_KEY = "db-v1";

let storePromise: Promise<Store> | null = null;
let persistChain: Promise<void> = Promise.resolve();
let persistDirty = false;

function idbOpen(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(): Promise<Store | null> {
  const db = await idbOpen();
  try {
    return await new Promise<Store | null>((resolve, reject) => {
      const req = db.transaction(IDB_STORE, "readonly")
        .objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve((req.result as Store | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

async function idbPut(store: Store): Promise<void> {
  const db = await idbOpen();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(store, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function loadStore(): Promise<Store> {
  if (!storePromise) {
    storePromise = (async () => {
      if (typeof indexedDB === "undefined") return {};
      try {
        return (await idbGet()) ?? {};
      } catch (err) {
        console.warn("Glyffa: IndexedDB tidak bisa dibaca, memakai memori sesi.", err);
        return {};
      }
    })();
  }
  return storePromise;
}

function schedulePersist(store: Store): Promise<void> {
  if (typeof indexedDB === "undefined") return Promise.resolve();
  persistDirty = true;
  persistChain = persistChain.then(async () => {
    if (!persistDirty) return;
    persistDirty = false;
    try {
      // Salin dalam agar mutasi berikutnya tidak mengubah yang sedang ditulis.
      await idbPut(JSON.parse(JSON.stringify(store)) as Store);
    } catch (err) {
      console.warn("Glyffa: gagal menyimpan ke IndexedDB.", err);
    }
  });
  return persistChain;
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
    let rows = rowsOf(store, this.t).slice();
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
  constructor(private runFn: (store: Store) => void) {}
  private async run(): Promise<void> {
    const store = await loadStore();
    this.runFn(store);
    await schedulePersist(store);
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
    values: (v) => new Mutation((store) => {
      rowsOf(store, t).push({ ...(v as Row) });
    }),
  }),
  update: (t) => ({
    set: (v) => ({
      where: (c) => new Mutation((store) => {
        for (const row of rowsOf(store, t)) {
          if (row[c.col] === c.value) Object.assign(row, v);
        }
      }),
    }),
  }),
  delete: (t) => {
    const all = new Mutation((store) => {
      store[t.__table] = [];
    }) as Mutation & { where(c: Condition): Mutation };
    all.where = (c) => new Mutation((store) => {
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
