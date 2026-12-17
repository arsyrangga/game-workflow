import type { AssetSpec } from "@studio/shared";

export interface GenerateContext { styleAnchors: string[]; workDir: string; signal?: AbortSignal }
export interface GenerateResult { file: string; mime: string; meta: Record<string, unknown> }
export interface AssetProvider { id: string; generate(spec: AssetSpec, ctx: GenerateContext): Promise<GenerateResult> }

export type ProviderErrorCode = "provider_unconfigured" | "provider_unauthorized" | "provider_failed" | "provider_timeout";
export class ProviderError extends Error {
  constructor(public code: ProviderErrorCode, message: string) {
    super(message);
    this.name = "ProviderError";
  }
}
