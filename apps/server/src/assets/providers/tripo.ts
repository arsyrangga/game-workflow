import fs from "node:fs";
import path from "node:path";
import type { AppConfig } from "../../config.js";
import { ProviderError, type AssetProvider } from "./types.js";

const FAIL = new Set(["failed", "cancelled", "banned", "expired"]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Tripo API v3: text-to-model, polling GET /tasks/{id}, unduh output.model_url segera (URL berumur pendek). */
export function createTripo(config: AppConfig): AssetProvider {
  async function call(method: string, url: string, body?: unknown): Promise<any> {
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: { authorization: `Bearer ${config.tripoApiKey}`, "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ProviderError("provider_failed", "Tripo tidak dapat dihubungi.");
    }
    if (res.status === 401 || res.status === 403) throw new ProviderError("provider_unauthorized", "Tripo menolak kunci API.");
    const data: any = await res.json().catch(() => undefined);
    if (!res.ok || !data || (data.code !== undefined && data.code !== 0)) throw new ProviderError("provider_failed", `Tripo gagal (status ${res.status}).`);
    return data.data;
  }

  return {
    id: "tripo",
    async generate(spec, ctx) {
      if (!config.tripoApiKey) throw new ProviderError("provider_unconfigured", "TRIPO_API_KEY belum diisi.");
      const prompt = `${spec.name}: ${spec.description}`;
      const { task_id } = await call("POST", `${config.tripoBaseUrl}/generation/text-to-model`, { prompt, model: config.tripoModel });
      const deadline = Date.now() + config.tripoTimeoutMs;
      for (;;) {
        const t = await call("GET", `${config.tripoBaseUrl}/tasks/${task_id}`);
        if (t.status === "success") {
          const url: unknown = t.output?.model_url;
          if (typeof url !== "string") throw new ProviderError("provider_failed", "Tripo tidak mengembalikan model_url.");
          let dl: Response;
          try { dl = await fetch(url); } catch { throw new ProviderError("provider_failed", "Gagal mengunduh model dari Tripo."); }
          if (!dl.ok) throw new ProviderError("provider_failed", `Unduhan model Tripo gagal (status ${dl.status}).`);
          fs.mkdirSync(ctx.workDir, { recursive: true });
          const file = path.join(ctx.workDir, `${spec.id}.glb`);
          fs.writeFileSync(file, Buffer.from(await dl.arrayBuffer()));
          return { file, mime: "model/gltf-binary", meta: { prompt, model: config.tripoModel, taskId: task_id } };
        }
        if (FAIL.has(t.status)) throw new ProviderError("provider_failed", `Tugas Tripo ${task_id} berakhir dengan status ${t.status}.`);
        if (Date.now() + config.tripoPollMs > deadline) throw new ProviderError("provider_timeout", `Tugas Tripo ${task_id} belum selesai dalam batas waktu.`);
        await sleep(config.tripoPollMs);
      }
    },
  };
}
