import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deleteDatabase, loadFreshModules } from "./local-db-regression-helpers";
import { loadImageMetadataPages } from "./image-pagination";

interface LegacyFixture {
  settings: Array<{ id: number; json: string }>;
  collections: Array<{ id: string; json: string; createdAt: number }>;
  icons: Array<{ id: string; collectionId: string; json: string }>;
  iconVersions: Array<{ id: string; iconId: string; json: string }>;
  packages: Array<{ id: string; collectionId: string; json: string }>;
  releases: Array<{ id: string; packageId: string; json: string }>;
  images: Array<{ id: string; name: string; kind: string; deletedAt: number | null; json: string; createdAt: number; updatedAt: number }>;
  jobs: Array<{ id: string; json: string }>;
  aiProviders: Array<{ id: string; json: string; createdAt: number }>;
  aiPresets: Array<{ id: string; json: string; createdAt: number }>;
  aiUsage: Array<{ id: string; providerId?: string; dayKey?: string; json: string; createdAt?: number }>;
  auditLog: Array<{ id: string; json: string; createdAt: number }>;
}

function migrationFixture(overrides: Partial<LegacyFixture> = {}): LegacyFixture {
  const image = {
    id: "legacy-image", name: "Migrated image", kind: "image", alt: "test", decorative: false,
    tags: [], categories: [], license: "MIT", source: "fixture", author: "test", width: 2, height: 1,
    mime: "image/png", variants: [
      { kind: "original", format: "png", width: 2, height: 1, bytes: 8, dataUrl: "data:image/png;base64,original" },
      { kind: "web", format: "png", width: 1, height: 1, bytes: 4, dataUrl: "data:image/png;base64,web" },
    ],
    analysis: null, sourceAssetId: null, svg: null, lint: [], favorite: false, deletedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
  };
  const provider = {
    id: "legacy-provider", displayName: "Private provider", providerType: "openai-compatible",
    baseUrl: "https://example.test/v1", apiKey: "byok-secret-should-survive", model: "model-1",
    enabled: true, createdAt: "2026-12-01T00:00:00.000Z",
  };
  const collection = { id: "legacy-collection", name: "Migrated", createdAt: "2026-12-01T00:00:00.000Z" };
  return {
    settings: [{ id: 1, json: JSON.stringify({ projectName: "Migrated Project", m2Seeded: true, m3Seeded: true }) }],
    collections: [{ id: collection.id, json: JSON.stringify(collection), createdAt: Date.parse(collection.createdAt) }],
    icons: [], iconVersions: [], packages: [], releases: [],
    images: [{ id: image.id, name: image.name, kind: image.kind, deletedAt: null, json: JSON.stringify(image), createdAt: Date.parse(image.createdAt), updatedAt: Date.parse(image.updatedAt) }],
    jobs: [],
    aiProviders: [{ id: provider.id, json: JSON.stringify(provider), createdAt: Date.parse(provider.createdAt) }],
    aiPresets: [], aiUsage: [], auditLog: [],
    ...overrides,
  };
}

async function installLegacyDatabase(snapshot: LegacyFixture): Promise<void> {
  const request = indexedDB.open("glyffa", 1);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onupgradeneeded = () => request.result.createObjectStore("kv");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const tx = db.transaction("kv", "readwrite");
  tx.objectStore("kv").put(snapshot, "db-v1");
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  db.close();
}

async function readLegacySource(): Promise<LegacyFixture | undefined> {
  const request = indexedDB.open("glyffa");
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const tx = db.transaction("kv", "readonly");
  const source = await new Promise<LegacyFixture | undefined>((resolve, reject) => {
    const get = tx.objectStore("kv").get("db-v1");
    get.onsuccess = () => resolve(get.result as LegacyFixture | undefined);
    get.onerror = () => reject(get.error);
  });
  db.close();
  return source;
}

async function readDatabaseRows(storeName: string): Promise<Record<string, unknown>[]> {
  const request = indexedDB.open("glyffa");
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const tx = db.transaction(storeName, "readonly");
  const rows = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
    const get = tx.objectStore(storeName).getAll();
    get.onsuccess = () => resolve(get.result as Record<string, unknown>[]);
    get.onerror = () => reject(get.error);
  });
  db.close();
  return rows;
}

async function writeImageFixtures(images: Record<string, unknown>[], payloads: Record<string, unknown>[]): Promise<void> {
  const request = indexedDB.open("glyffa");
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const tx = db.transaction(["images", "imagePayloads"], "readwrite");
  for (const image of images) tx.objectStore("images").put(image);
  for (const payload of payloads) tx.objectStore("imagePayloads").put(payload);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  db.close();
}

async function readMigrationProgress(): Promise<Record<string, unknown> | undefined> {
  const request = indexedDB.open("glyffa");
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const tx = db.transaction("meta", "readonly");
  const progress = await new Promise<Record<string, unknown> | undefined>((resolve, reject) => {
    const get = tx.objectStore("meta").get("v2-migration");
    get.onsuccess = () => resolve(get.result as Record<string, unknown> | undefined);
    get.onerror = () => reject(get.error);
  });
  db.close();
  return progress;
}

describe("versioned IndexedDB migration", () => {
  beforeEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await deleteDatabase();
  });

  it("migrates image payloads and provider keys while retaining the v1 source", async () => {
    const usage = {
      id: "usage-after-provider-delete", providerId: "permanently-deleted-provider", providerName: "Removed provider",
      at: "2026-12-01T00:00:00.000Z", dayKey: "2026-12-01", model: "model-1", task: "svg-generation",
      item: "icon", status: "ok", errorCode: "", promptTokens: 1, completionTokens: 1, totalTokens: 2,
    };
    const source = migrationFixture({ aiUsage: [{ id: usage.id, providerId: usage.providerId, dayKey: usage.dayKey, json: JSON.stringify(usage), createdAt: Date.parse(usage.at) }] });
    await installLegacyDatabase(source);
    const { api } = await loadFreshModules();
    const state = await api.getState({}) as unknown as { projectName: string; images: Array<{ id: string; variants: Array<{ kind: string }> }> };
    expect(state.projectName).toBe("Migrated Project");
    expect(state.images.find((image) => image.id === "legacy-image")?.variants.map((variant: { kind: string }) => variant.kind))
      .toEqual(["original", "web"]);
    const metadata = await readDatabaseRows("images");
    const migratedMetadata = JSON.parse(String(metadata[0]?.json)) as { variants: Array<Record<string, unknown>> };
    expect(migratedMetadata.variants.map((variant) => variant["kind"])).toEqual(["original", "web"]);
    expect(migratedMetadata.variants.every((variant) => !("dataUrl" in variant))).toBe(true);
    const payloads = await readDatabaseRows("imagePayloads");
    expect(payloads.map((payload) => payload.id).sort()).toEqual([
      JSON.stringify(["legacy-image", "original"]), JSON.stringify(["legacy-image", "web"]),
    ].sort());
    const providers = await readDatabaseRows("aiProviders");
    expect(JSON.parse(String(providers[0]?.json)).apiKey).toBe("byok-secret-should-survive");
    const usageRows = await readDatabaseRows("aiUsage");
    expect(usageRows).toContainEqual(expect.objectContaining({ id: usage.id, providerId: usage.providerId }));
    const aiState = await api.getAiState({});
    expect(aiState.usage).toContainEqual(expect.objectContaining({ id: usage.id, providerId: usage.providerId }));
    expect(await readLegacySource()).toEqual(source);
  });

  it("pages 500 image metadata records without reading payloads and hydrates one selected detail", async () => {
    const { api: bootstrap } = await loadFreshModules();
    await bootstrap.getState({});
    const payload = `data:image/png;base64,${"A".repeat(4096)}`;
    const baselineIds = Array.from({ length: 500 }, (_, index) => `phase-six-large-${String(index).padStart(3, "0")}`);
    const createdAt = "2026-12-01T00:00:00.000Z";
    const images = baselineIds.map((id) => ({
      id, name: id, kind: "image", deletedAt: null,
      createdAt: Date.parse(createdAt), updatedAt: Date.parse(createdAt),
      json: JSON.stringify({
        id, name: id, kind: "image", alt: id, decorative: false, tags: [], categories: [],
        license: "MIT", source: "fixture", author: "test", width: 1, height: 1, mime: "image/png",
        variants: [{ kind: "original", format: "png", width: 1, height: 1, bytes: 3072 }],
        analysis: null, sourceAssetId: null, svg: null, lint: [], favorite: false, deletedAt: null,
        createdAt, updatedAt: createdAt,
      }),
    }));
    const payloads = baselineIds.map((imageId) => ({
      id: JSON.stringify([imageId, "original"]), imageId, kind: "original", position: 0,
      dataUrl: payload, format: "png", width: 1, height: 1, bytes: 3072,
    }));
    await writeImageFixtures(images, payloads);
    const { api, localDb } = await loadFreshModules();
    await api.getState({});

    localDb.resetImagePayloadReadMetrics();
    for (const imageId of baselineIds) await api.getImageDetail({ imageId });
    const eagerPayloadReads = localDb.getImagePayloadReadMetrics();
    expect(eagerPayloadReads).toEqual({ requests: 500, rows: 500, bytes: 500 * payload.length });
    localDb.resetImagePayloadReadMetrics();

    const state = await api.getState({});
    const paged = await loadImageMetadataPages(state.images, state.imagePage.nextCursor, async (cursor) => {
      const page = await api.listImages({ cursor: cursor ?? undefined });
      return { items: page.items as unknown as typeof state.images, nextCursor: page.nextCursor };
    });
    const pagedIds = paged.filter((image) => baselineIds.includes(String(image.id))).map((image) => String(image.id));
    expect(pagedIds.sort()).toEqual([...baselineIds].sort());
    expect(paged).toHaveLength(state.imagePage.total);
    expect(localDb.getImagePayloadReadMetrics()).toEqual({ requests: 0, rows: 0, bytes: 0 });

    const selectedDetail = await api.getImageDetail({ imageId: baselineIds[0]! });
    expect((selectedDetail.variants as Array<Record<string, unknown>>)[0]?.["dataUrl"]).toBe(payload);
    expect(localDb.getImagePayloadReadMetrics()).toEqual({ requests: 1, rows: 1, bytes: payload.length });
    expect(localDb.getImagePayloadReadMetrics().rows).toBeLessThan(eagerPayloadReads.rows);
    expect(localDb.getImagePayloadReadMetrics().bytes).toBeLessThan(eagerPayloadReads.bytes);
  }, 30000);

  it("loads full metadata from the first page when no initial slice is provided", async () => {
    const pages = await loadImageMetadataPages([], null, async (cursor) => ({
      items: cursor === null ? [1, 2] : cursor === "next" ? [3] : [],
      nextCursor: cursor === null ? "next" : null,
    }));
    expect(pages).toEqual([1, 2, 3]);
  });

  it("counts deleted image metadata by kind without reading payloads", async () => {
    const { api, localDb } = await loadFreshModules();
    await api.getState({});
    const imported = await api.importImages({
      jobType: "impor-gambar", jobDetail: "trash counts fixture",
      items: Array.from({ length: 2 }, (_, index) => ({
        name: `phase-six-trash-${index}`, kind: "image" as const, alt: "fixture", decorative: false,
        tags: [], categories: [], license: "MIT", source: "fixture", author: "test",
        width: 1, height: 1, mime: "image/png",
        variants: [{ kind: "original" as const, format: "png", width: 1, height: 1, bytes: 4, dataUrl: "data:image/png;base64,AAAA" }],
        analysis: null, sourceAssetId: null,
      })),
    });
    const firstId = String(imported.report[0]?.["id"]);
    await api.deleteImage({ id: firstId, permanent: false });
    localDb.resetImagePayloadReadMetrics();

    const counts = await api.getImageMetadataCounts({});

    expect(counts.deleted).toBe(1);
    expect(counts.deletedByKind.image).toBe(1);
    expect(counts.byKind.image).toBe(3);
    expect(counts.activeByKind.image).toBe(2);
    expect(localDb.getImagePayloadReadMetrics()).toEqual({ requests: 0, rows: 0, bytes: 0 });
  });

  it("keeps image metadata and payloads split through ordinary writes", async () => {
    const { api } = await loadFreshModules();
    await api.getState({});
    const imported = await api.importImages({
      jobType: "impor-gambar", jobDetail: "regression fixture",
      items: [{
        name: "split-image", kind: "image", alt: "split image", decorative: false,
        tags: [], categories: [], license: "MIT", source: "fixture", author: "test",
        width: 1, height: 1, mime: "image/png",
        variants: [{ kind: "original", format: "png", width: 1, height: 1, bytes: 4, dataUrl: "data:image/png;base64,AAAA" }],
        analysis: null, sourceAssetId: null,
      }],
    });
    expect(imported.ok).toBe(true);
    const imageId = String(imported.report[0]?.["id"]);
    expect(imageId).not.toBe("");
    const assertSplitImage = async (id = imageId) => {
      const metadata = (await readDatabaseRows("images")).find((row) => row.id === id);
      expect(metadata).toBeDefined();
      const metadataImage = JSON.parse(String(metadata?.json)) as { variants: Array<Record<string, unknown>> };
      expect(metadataImage.variants.every((variant) => !("dataUrl" in variant))).toBe(true);
      const payloads = await readDatabaseRows("imagePayloads");
      expect(payloads).toContainEqual(expect.objectContaining({
        id: JSON.stringify([id, "original"]), imageId: id, kind: "original", dataUrl: "data:image/png;base64,AAAA",
      }));
    };
    await assertSplitImage();

    const updated = await api.updateImageMetadata({
      id: imageId, name: "split-image-updated", kind: "image", alt: "updated", decorative: false,
      tags: [], categories: [], license: "MIT", source: "fixture", author: "test",
    });
    expect(updated.ok).toBe(true);
    await assertSplitImage();

  });

  it("retries after an interrupted copy without exposing partial v2 data", async () => {
    const source = migrationFixture({
      aiProviders: Array.from({ length: 105 }, (_, index) => ({
        id: `provider-${index}`, json: JSON.stringify({ id: `provider-${index}`, displayName: `Provider ${index}`, providerType: "mock", createdAt: "2026-12-01T00:00:00.000Z" }), createdAt: 1796083200000,
      })),
    });
    await installLegacyDatabase(source);
    const { api, localDb } = await loadFreshModules();
    const nativePut = IDBObjectStore.prototype.put;
    let interrupted = false;
    const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      const rowId = value && typeof value === "object" && "id" in value ? value.id : undefined;
      if (this.name === "aiProviders" && rowId === "provider-100" && !interrupted) {
        interrupted = true;
        this.transaction.abort();
      }
      return key === undefined ? nativePut.call(this, value) : nativePut.call(this, value, key);
    });
    await expect(api.getState({})).rejects.toThrow("Migrasi penyimpanan gagal");
    expect(interrupted).toBe(true);
    expect(localDb.getStorageStatus()).toMatchObject({ state: "migration-failure" });
    const interruptedRows = await readDatabaseRows("aiProviders");
    expect(interruptedRows).toHaveLength(100);
    expect(new Set(interruptedRows.map((row) => row.id)).size).toBe(100);
    expect(interruptedRows.some((row) => row.id === "provider-100")).toBe(false);
    expect(await readMigrationProgress()).toMatchObject({ status: "copying", entity: 8, offset: 100 });
    expect(await readLegacySource()).toEqual(source);
    put.mockRestore();
    expect((await api.getState({})).projectName).toBe("Migrated Project");
    const migratedProviders = await readDatabaseRows("aiProviders");
    expect(migratedProviders).toHaveLength(105);
    expect(new Set(migratedProviders.map((row) => row.id)).size).toBe(105);
    expect(await readLegacySource()).toEqual(source);
  });

  it("rejects a source with invalid relations before copying and keeps the source", async () => {
    const source = migrationFixture({
      icons: [{ id: "orphan-icon", collectionId: "missing-collection", json: JSON.stringify({ id: "orphan-icon", collectionId: "missing-collection" }) }],
    });
    await installLegacyDatabase(source);
    const { api, localDb } = await loadFreshModules();
    await expect(api.getState({})).rejects.toThrow("Migrasi penyimpanan gagal");
    expect(localDb.getStorageStatus()).toMatchObject({ state: "migration-failure" });
    expect(await readDatabaseRows("icons")).toEqual([]);
    expect(await readLegacySource()).toEqual(source);
  });

  it("rejects a destination mismatch during verification and retries from retained v1", async () => {
    const source = migrationFixture();
    await installLegacyDatabase(source);
    const { api, localDb } = await loadFreshModules();
    const nativePut = IDBObjectStore.prototype.put;
    let corrupted = false;
    const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (this.name === "collections" && !corrupted && value && typeof value === "object") {
        corrupted = true;
        const row = value as Record<string, unknown>;
        return key === undefined
          ? nativePut.call(this, { ...row, json: JSON.stringify({ id: row.id, name: "corrupted" }) })
          : nativePut.call(this, { ...row, json: JSON.stringify({ id: row.id, name: "corrupted" }) }, key);
      }
      return key === undefined ? nativePut.call(this, value) : nativePut.call(this, value, key);
    });
    await expect(api.getState({})).rejects.toThrow("Migrasi penyimpanan gagal");
    expect(localDb.getStorageStatus()).toMatchObject({ state: "migration-failure" });
    expect(await readDatabaseRows("collections")).toEqual([]);
    expect(await readLegacySource()).toEqual(source);
    put.mockRestore();
    expect((await api.getState({})).projectName).toBe("Migrated Project");
    expect(await readLegacySource()).toEqual(source);
  });

  it("reports write exhaustion during migration and retries with the v1 source intact", async () => {
    const source = migrationFixture();
    await installLegacyDatabase(source);
    const { api, localDb } = await loadFreshModules();
    const nativePut = IDBObjectStore.prototype.put;
    let exhausted = false;
    const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (this.name === "aiProviders" && !exhausted) {
        exhausted = true;
        throw new DOMException("simulated quota exhaustion", "QuotaExceededError");
      }
      return key === undefined ? nativePut.call(this, value) : nativePut.call(this, value, key);
    });
    await expect(api.getState({})).rejects.toThrow("Migrasi penyimpanan gagal");
    expect(localDb.getStorageStatus()).toMatchObject({ state: "migration-failure" });
    expect(await readLegacySource()).toEqual(source);
    put.mockRestore();
    expect((await api.getState({})).projectName).toBe("Migrated Project");
    expect(await readLegacySource()).toEqual(source);
  });
});
