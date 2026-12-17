import type { AppConfig } from "../../config.js";
import type { LlmClient } from "../../llm/client.js";
import { createSeedream } from "./seedream.js";
import { createSculta } from "./sculta.js";
import { createTripo } from "./tripo.js";
import type { AssetProvider } from "./types.js";

export function createProviders(config: AppConfig, llm: LlmClient): Record<string, AssetProvider> {
  return { seedream: createSeedream(config), tripo: createTripo(config), sculta: createSculta(config, { llm }) };
}
