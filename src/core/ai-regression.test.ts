import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { api as apiModuleType } from "../api";
import {
  checkSpend,
  DEFAULT_SPEND_LIMITS,
  isBlockedIpLiteral,
  validateBaseUrl,
} from "./ai-core";

describe("AI configuration safety guards", () => {
  it("accepts and normalizes safe HTTPS provider URLs", () => {
    expect(validateBaseUrl("  https://api.example.com/v1/  ")).toEqual({
      ok: true,
      message: "",
      normalized: "https://api.example.com/v1",
    });
  });

  it.each([
    "http://api.example.com/v1",
    "https://localhost/v1",
    "https://studio.localhost/v1",
    "https://10.1.2.3/v1",
    "https://172.20.0.4/v1",
    "https://192.168.1.10/v1",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/v1",
  ])("rejects unsafe provider URL %s", (url) => {
    expect(validateBaseUrl(url).ok).toBe(false);
  });

  it.each([
    "127.0.0.1",
    "10.0.0.1",
    "172.31.255.255",
    "192.168.0.1",
    "169.254.169.254",
    "::1",
  ])("recognizes blocked IP literal %s", (host) => {
    expect(isBlockedIpLiteral(host)).toBe(true);
  });

  it("allows calls below spend limits and rejects at each configured boundary", () => {
    const base = { limits: { ...DEFAULT_SPEND_LIMITS }, callsToday: 0, callsProviderToday: 0, callsThisJob: 0 };
    expect(checkSpend(base)).toBeNull();

    expect(checkSpend({
      ...base,
      limits: { ...base.limits, maxCallsPerJob: 3 },
      callsThisJob: 2,
    })).toBeNull();
    expect(checkSpend({
      ...base,
      limits: { ...base.limits, maxCallsPerJob: 3 },
      callsThisJob: 3,
    })).toContain("per job");

    expect(checkSpend({
      ...base,
      limits: { ...base.limits, maxCallsPerDay: 3 },
      callsToday: 3,
    })).toContain("per hari");
    expect(checkSpend({
      ...base,
      limits: { ...base.limits, maxCallsPerProviderPerDay: 3 },
      callsProviderToday: 3,
    })).toContain("untuk provider ini");
  });
});


afterEach(() => {
  vi.unstubAllGlobals();
});
const deleteDatabase = async () => {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase("glyffa");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Glyffa IndexedDB deletion was blocked"));
  });
};

describe("AI provider backup and restore", () => {
  let app: typeof apiModuleType;

  beforeEach(async () => {
    vi.resetModules();
    await deleteDatabase();
    // Fresh module instances reset local-db's cached IndexedDB store promise.
    app = (await import("../api")).api;
  });

  it("rejects provider responses larger than 1 MB through the provider probe action", async () => {
    const saved = await app.saveProvider({
      displayName: "Oversized response test provider",
      providerType: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      apiKey: "offline-test-key",
      defaultModel: "offline-test-model",
      enabled: true,
      timeoutMs: 30_000,
    });
    expect(saved.ok).toBe(true);

    const oversizedResponse = JSON.stringify({
      choices: [{ message: { content: "x".repeat(1024 * 1024) } }],
    });
    const fetchMock = vi.fn(async () => new Response(oversizedResponse, {
      status: 200,
      headers: { "content-type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await app.probeProvider({
      providerId: String(saved.provider["id"]),
      model: "offline-test-model",
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(result.ok).toBe(false);
    expect(result.code).toBe("PROVIDER_BAD_RESPONSE");
    expect(result.message).toContain("Respons provider melebihi batas 1 MB.");
  });

  it("accepts an exactly 1 MiB response without Content-Length", async () => {
    const saved = await app.saveProvider({
      displayName: "Exact response test provider", providerType: "openai-compatible",
      baseUrl: "https://api.example.com/v1", apiKey: "offline-test-key",
      defaultModel: "offline-test-model", enabled: true, timeoutMs: 30_000,
    });
    const prefix = '{"choices":[{"message":{"content":"';
    const suffix = '"}}]}';
    const body = prefix + "x".repeat(1024 * 1024 - new TextEncoder().encode(prefix + suffix).length) + suffix;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body, {
      status: 200, headers: { "content-type": "application/json" },
    })));

    const result = await app.probeProvider({ providerId: String(saved.provider["id"]), model: "offline-test-model" });
    expect(result.ok).toBe(true);
  });

  it("rejects a streamed response above 1 MiB and cancels the body", async () => {
    const saved = await app.saveProvider({
      displayName: "Stream limit test provider", providerType: "openai-compatible",
      baseUrl: "https://api.example.com/v1", apiKey: "offline-test-key",
      defaultModel: "offline-test-model", enabled: true, timeoutMs: 30_000,
    });
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("x".repeat(1024 * 1024)));
        controller.enqueue(new TextEncoder().encode("x"));
      },
      cancel() {
        cancelled = true;
        return new Promise<void>(() => undefined);
      },
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body, {
      status: 200, headers: { "content-type": "application/json" },
    })));

    const result = await app.probeProvider({ providerId: String(saved.provider["id"]), model: "offline-test-model" });
    expect(result.ok).toBe(false);
    expect(result.code).toBe("PROVIDER_BAD_RESPONSE");
    expect(cancelled).toBe(true);
  });

  it("keeps the provider timeout active while reading the response body", async () => {
    const saved = await app.saveProvider({
      displayName: "Slow body test provider", providerType: "openai-compatible",
      baseUrl: "https://api.example.com/v1", apiKey: "offline-test-key",
      defaultModel: "offline-test-model", enabled: true, timeoutMs: 1000,
    });
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const signal = init.signal as AbortSignal;
          signal.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")));
        },
      });
      return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
    }));

    const result = await app.probeProvider({ providerId: String(saved.provider["id"]), model: "offline-test-model" });
    expect(result.ok).toBe(false);
    expect(result.code).toBe("PROVIDER_TIMEOUT");
  });

  it("reports provider body read failures", async () => {
    const saved = await app.saveProvider({
      displayName: "Body failure test provider", providerType: "openai-compatible",
      baseUrl: "https://api.example.com/v1", apiKey: "offline-test-key",
      defaultModel: "offline-test-model", enabled: true, timeoutMs: 30_000,
    });
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.error(new Error("offline body failure")); },
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body, {
      status: 200, headers: { "content-type": "application/json" },
    })));

    const result = await app.probeProvider({ providerId: String(saved.provider["id"]), model: "offline-test-model" });
    expect(result.ok).toBe(false);
    expect(result.code).toBe("PROVIDER_BAD_RESPONSE");
    expect(result.message).toContain("Body respons tidak bisa dibaca.");
  });

  it("rejects malformed restores without changing persisted state", async () => {
    const initial = await app.getState({});
    const invalidBackup = {
      format: "glyffa-backup", version: 1,
      collections: [], icons: [], versions: [], images: [], packages: [], releases: [],
      providers: [], presets: [],
    };

    const result = await app.importBackup({ content: JSON.stringify(invalidBackup), confirm: true });
    expect(result.ok).toBe(false);
    expect((await app.getState({})).projectName).toBe(initial.projectName);
  });

  it.each([
    ["package collection relation", (backup: Record<string, unknown>) => {
      const packages = backup["packages"] as Array<Record<string, unknown>>;
      packages.push({ id: "invalid-package", collectionId: "missing-collection", createdAt: new Date().toISOString() });
    }],
    ["non-numeric spend limit", (backup: Record<string, unknown>) => {
      (backup["spendLimits"] as Record<string, unknown>).maxTokensPerCall = "not-a-number";
    }],
  ])("rejects restore with invalid %s before changing persisted state", async (_label, corrupt) => {
    const initial = await app.getState({});
    const exported = await app.exportBackup({});
    const backup = JSON.parse(exported.content) as Record<string, unknown>;
    corrupt(backup);

    const result = await app.importBackup({ content: JSON.stringify(backup), confirm: true });
    expect(result.ok).toBe(false);
    expect((await app.getState({})).projectName).toBe(initial.projectName);
  });

  it("keeps the previous snapshot when the restore transaction fails", async () => {
    const initial = await app.getState({});
    const exported = await app.exportBackup({});
    const backup = JSON.parse(exported.content) as Record<string, unknown>;
    backup.projectName = "Must not be committed";
    const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new Error("simulated persistence failure");
    });

    await expect(app.importBackup({ content: JSON.stringify(backup), confirm: true })).rejects.toThrow("tidak dapat disimpan");
    put.mockRestore();
    expect((await app.getState({})).projectName).toBe(initial.projectName);
  });
  it("omits provider key material on export and strips crafted keys on restore", async () => {
    const secret = "offline-regression-secret-7f43d1";
    const saved = await app.saveProvider({
      displayName: "Backup test provider",
      providerType: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      apiKey: secret,
      defaultModel: "offline-test-model",
      enabled: true,
      timeoutMs: 30_000,
    });
    expect(saved.ok).toBe(true);

    await app.renameProject({ name: "Backup regression project" });
    const exported = await app.exportBackup({});
    expect(exported.ok).toBe(true);
    expect(exported.content).not.toContain(secret);

    const backup = JSON.parse(exported.content) as {
      projectName: string;
      providers: Array<Record<string, unknown>>;
    };
    const exportedProvider = backup.providers.find((provider) => provider.id === saved.provider["id"]);
    expect(exportedProvider).toBeDefined();
    expect(exportedProvider).not.toHaveProperty("apiKey");
    expect(exportedProvider).toMatchObject({ hasKey: true });

    backup.projectName = "Restored backup project";
    backup.providers = backup.providers.map((provider) => provider.id === saved.provider["id"]
      ? { ...provider, apiKey: secret }
      : provider);
    const restored = await app.importBackup({ content: JSON.stringify(backup), confirm: true });
    expect(restored.ok).toBe(true);
    expect(restored.report.join(" ")).toContain("API key yang ada di file backup DIBUANG");

    const aiState = await app.getAiState({});
    const restoredProvider = aiState.providers.find((provider) => provider["id"] === saved.provider["id"]);
    expect(restoredProvider).toMatchObject({ hasKey: false, keyMasked: "belum ada key" });
    expect(JSON.stringify(restoredProvider)).not.toContain(secret);

    const state = await app.getState({});
    expect(state.projectName).toBe("Restored backup project");
    expect(state.collections.length).toBeGreaterThan(0);
  });
});
