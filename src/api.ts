// Klien API lokal Glyffa: memanggil handler action yang sama dengan versi
// Space, langsung di browser, dengan validasi Zod request/response yang sama.
// Tidak ada jaringan ke server Glyffa; satu-satunya panggilan keluar adalah
// ke provider AI pilihan pengguna (BYOK) dari dalam handler generate.

import type { z } from "zod";
import { Actions } from "./core/actions";
import { makeCtx, type ActionDef } from "./core/local-db";

export type { Actions };

type Api = {
  [K in keyof typeof Actions]: (
    args: z.infer<(typeof Actions)[K]["request"]>,
  ) => Promise<z.infer<(typeof Actions)[K]["response"]>>;
};

function callAction(
  def: ActionDef<z.ZodTypeAny, z.ZodTypeAny>,
  args: unknown,
): Promise<unknown> {
  return (async () => {
    const parsedArgs = def.request.parse(args ?? {});
    const result = await def.handler(makeCtx(), parsedArgs);
    return def.response.parse(result);
  })();
}

export const api = new Proxy({} as Api, {
  get(_target, prop: string) {
    const def = (Actions as Record<string, ActionDef<z.ZodTypeAny, z.ZodTypeAny>>)[prop];
    if (!def) throw new Error(`Action tidak dikenal: ${prop}`);
    return (args: unknown) => callAction(def, args);
  },
});

export type ApiResponse<
  T extends Record<string, (...args: never[]) => Promise<unknown>>,
  K extends keyof T,
> = Awaited<ReturnType<T[K]>>;
