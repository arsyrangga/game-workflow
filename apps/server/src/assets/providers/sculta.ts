import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { AppConfig } from "../../config.js";
import type { LlmClient } from "../../llm/client.js";
import { ProviderError, type AssetProvider } from "./types.js";

const run = promisify(execFile);

/** Sculta (CLI): LLM peran bulk menulis skrip Sculta-Pipe, lalu `sculta eval --strict --out x.glb x.sculta`. */
export function createSculta(config: AppConfig, deps: { llm: LlmClient }): AssetProvider {
  const [cmd, ...baseArgs] = config.scultaCmd.split(/\s+/).filter(Boolean) as [string, ...string[]];

  async function exec(args: string[]): Promise<{ stdout: string }> {
    try {
      return await run(cmd, [...baseArgs, ...args], { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 });
    } catch (e: any) {
      if (e.code === "ENOENT") throw new ProviderError("provider_unconfigured", `Perintah Sculta "${config.scultaCmd}" tidak ditemukan. Pasang Sculta atau set SCULTA_CMD="npx -y sculta-3d".`);
      throw new ProviderError("provider_failed", `Sculta gagal: ${String(e.stderr || e.message).trim()}`);
    }
  }

  return {
    id: "sculta",
    async generate(spec, ctx) {
      let specDoc = "";
      try { specDoc = (await exec(["spec"])).stdout.slice(0, 6000); } catch (e) { if ((e as ProviderError).code === "provider_unconfigured") throw e; }
      const { text } = await deps.llm.chat("bulk", [
        { role: "system", content: `Tulis satu skrip Sculta-Pipe (bahasa deklaratif, mis. \`box(4, 2, 0.4) | cut(cyl(0.5, 1))\`) untuk model 3D low-poly hard-surface. Hanya keluarkan skrip, tanpa penjelasan atau pagar kode.\nReferensi bahasa dari \`sculta spec\`:\n${specDoc || "(tidak tersedia)"}` },
        { role: "user", content: `${spec.name}: ${spec.description}` },
      ]);
      const script = text.replace(/```[a-z]*\n?|```/gi, "").trim();
      fs.mkdirSync(ctx.workDir, { recursive: true });
      const scriptFile = path.join(ctx.workDir, `${spec.id}.sculta`);
      const out = path.join(ctx.workDir, `${spec.id}.glb`);
      fs.writeFileSync(scriptFile, script);
      await exec(["eval", "--strict", "--out", out, scriptFile]);
      if (!fs.existsSync(out)) throw new ProviderError("provider_failed", "Sculta tidak menghasilkan berkas .glb.");
      return { file: out, mime: "model/gltf-binary", meta: { script } };
    },
  };
}
