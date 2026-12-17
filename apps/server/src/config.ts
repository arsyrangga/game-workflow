import path from "node:path";

export interface AppConfig {
  port: number;
  llmBaseUrl: string;
  llmApiKey?: string;
  openrouterApiKey?: string;
  tripoApiKey?: string;
  githubToken?: string;
  dataDir: string;
  workspaceDir: string;
}

const opt = (v: string | undefined): string | undefined => (v && v.trim() !== "" ? v : undefined);

export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  return {
    port: Number(opt(env.PORT) ?? 8787),
    llmBaseUrl: opt(env.LLM_BASE_URL) ?? "http://localhost:20128/v1",
    llmApiKey: opt(env.LLM_API_KEY),
    openrouterApiKey: opt(env.OPENROUTER_API_KEY),
    tripoApiKey: opt(env.TRIPO_API_KEY),
    githubToken: opt(env.GITHUB_TOKEN),
    dataDir: path.resolve(opt(env.DATA_DIR) ?? "./data"),
    workspaceDir: path.resolve(opt(env.WORKSPACE_DIR) ?? "./workspace"),
  };
}
