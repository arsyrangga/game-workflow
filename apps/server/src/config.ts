import path from "node:path";

export interface AppConfig {
  port: number;
  llmBaseUrl: string;
  llmApiKey?: string;
  openrouterApiKey?: string;
  tripoApiKey?: string;
  githubToken?: string;
  openrouterBaseUrl: string;
  tripoBaseUrl: string;
  tripoModel: string;
  tripoPollMs: number;
  tripoTimeoutMs: number;
  scultaCmd: string;
  llmTimeoutMs: number;
  allowedHosts: string[];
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
    openrouterBaseUrl: opt(env.OPENROUTER_BASE_URL) ?? "https://openrouter.ai/api/v1",
    tripoBaseUrl: opt(env.TRIPO_BASE_URL) ?? "https://openapi.tripo3d.com/v3",
    tripoModel: opt(env.TRIPO_MODEL) ?? "v3.1-20260211",
    tripoPollMs: Number(opt(env.TRIPO_POLL_MS) ?? 3000),
    tripoTimeoutMs: Number(opt(env.TRIPO_TIMEOUT_MS) ?? 600000),
    scultaCmd: opt(env.SCULTA_CMD) ?? "sculta",
    llmTimeoutMs: Number(opt(env.LLM_TIMEOUT_MS) ?? 180000),
    allowedHosts: (opt(env.ALLOWED_HOSTS) ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean),
    dataDir: path.resolve(opt(env.DATA_DIR) ?? "./data"),
    workspaceDir: path.resolve(opt(env.WORKSPACE_DIR) ?? "./workspace"),
  };
}
