import fs from "node:fs";
import path from "node:path";
import type { AppConfig } from "../../config.js";
import { ProviderError, type AssetProvider } from "./types.js";

export const SEEDREAM_MODEL = "bytedance-seed/seedream-5-5";
const KIND_HINT: Record<string, string> = {
  sprite: "game sprite, single subject, isolated on a transparent background",
  ui: "game UI icon, clean, isolated on a transparent background",
  tileset: "seamless game tile, top-down friendly",
  background: "game background illustration, wide composition",
};
const mimeOf = (f: string) => (f.endsWith(".webp") ? "image/webp" : f.endsWith(".jpg") || f.endsWith(".jpeg") ? "image/jpeg" : "image/png");

/** Seedream 5.5 lewat endpoint OpenRouter POST /images (b64_json). */
export function createSeedream(config: AppConfig): AssetProvider {
  return {
    id: "seedream",
    async generate(spec, ctx) {
      if (!config.openrouterApiKey) throw new ProviderError("provider_unconfigured", "OPENROUTER_API_KEY belum diisi.");
      const prompt = `${spec.name}: ${spec.description}. ${KIND_HINT[spec.kind] ?? ""}`.trim();
      const body: Record<string, unknown> = { model: SEEDREAM_MODEL, prompt, output_format: "png" };
      if (ctx.styleAnchors.length > 0) {
        body.input_references = ctx.styleAnchors.slice(0, 3).map((f) => ({
          type: "image_url",
          image_url: { url: `data:${mimeOf(f)};base64,${fs.readFileSync(f).toString("base64")}` },
        }));
      }
      let res: Response;
      try {
        res = await fetch(`${config.openrouterBaseUrl}/images`, {
          method: "POST",
          headers: { authorization: `Bearer ${config.openrouterApiKey}`, "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: ctx.signal,
        });
      } catch {
        throw new ProviderError("provider_failed", "OpenRouter tidak dapat dihubungi.");
      }
      if (res.status === 401 || res.status === 403) throw new ProviderError("provider_unauthorized", "OpenRouter menolak kunci API.");
      if (!res.ok) throw new ProviderError("provider_failed", `OpenRouter mengembalikan status ${res.status}.`);
      const data: any = await res.json().catch(() => undefined);
      const b64 = data?.data?.[0]?.b64_json;
      if (typeof b64 !== "string") throw new ProviderError("provider_failed", "Respons OpenRouter tidak memuat gambar.");
      const mime: string = data.data[0].media_type ?? "image/png";
      const file = path.join(ctx.workDir, `${spec.id}.${mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png"}`);
      fs.mkdirSync(ctx.workDir, { recursive: true });
      fs.writeFileSync(file, Buffer.from(b64, "base64"));
      return { file, mime, meta: { prompt, model: SEEDREAM_MODEL, costUsd: data.usage?.cost } };
    },
  };
}
