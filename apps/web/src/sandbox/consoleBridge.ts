export interface RuntimeError { message: string; stack?: string; source: "console" | "load_asset" | "shader" }

const SOURCES = new Set(["console", "load_asset", "shader"]);

/** Mendengarkan error dari iframe game. Pesan dari jendela lain diabaikan (cek event.source) dan isinya divalidasi. */
export function attachConsoleBridge(getWindow: () => Window | null, onError: (e: RuntimeError) => void): () => void {
  const handler = (ev: MessageEvent) => {
    const game = getWindow();
    if (!game || ev.source !== game) return;
    const d = ev.data as { __studio?: unknown; error?: { message?: unknown; stack?: unknown; source?: unknown } } | null;
    if (!d || typeof d !== "object" || d.__studio !== "runtime-error" || !d.error) return;
    const { message, stack, source } = d.error;
    if (typeof message !== "string" || typeof source !== "string" || !SOURCES.has(source)) return;
    onError({
      message: message.slice(0, 4000),
      stack: typeof stack === "string" ? stack.slice(0, 20000) : undefined,
      source: source as RuntimeError["source"],
    });
  };
  window.addEventListener("message", handler);
  return () => window.removeEventListener("message", handler);
}
