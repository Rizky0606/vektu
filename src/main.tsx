import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { setInvalidateHook } from "./core/local-db";
import "./theme.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 0, refetchOnWindowFocus: false },
  },
});

// Handler lokal memanggil ctx.invalidateQueries() setelah mutasi;
// teruskan ke React Query agar UI selalu membaca state terbaru dari IndexedDB.
setInvalidateHook(() => {
  void queryClient.invalidateQueries();
});

const rootEl = document.querySelector<HTMLElement>("#root");
if (!rootEl) {
  throw new Error("missing #root element");
}

createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
