import { vi } from "vitest";
import type { api as ApiModule } from "../api";
import type * as LocalDbModule from "./local-db";

export async function deleteDatabase(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase("glyffa");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Glyffa IndexedDB deletion was blocked"));
  });
}

export async function loadFreshModules(): Promise<{
  api: typeof ApiModule;
  localDb: typeof LocalDbModule;
}> {
  vi.resetModules();
  const [{ api }, localDb] = await Promise.all([
    import("../api"),
    import("./local-db"),
  ]);
  return { api, localDb };
}
