import Fastify, { type FastifyInstance } from "fastify";
import path from "node:path";
import type { AppConfig } from "./config.js";
import { openDb, type Db } from "./db.js";
import { createLlmClient, type LlmClient } from "./llm/client.js";
import { settingsRoutes } from "./routes/settings.js";
import { projectRoutes } from "./routes/projects.js";
import { costRoutes } from "./routes/cost.js";

export interface AppDeps { llm: LlmClient }

export function buildApp(config: AppConfig, db: Db = openDb(path.join(config.dataDir, "studio.db")), deps?: Partial<AppDeps>): FastifyInstance {
  const app = Fastify({ logger: false });
  const full: AppDeps = { llm: deps?.llm ?? createLlmClient(config, db) };
  app.get("/api/health", async () => ({ ok: true }));
  settingsRoutes(app, config, db);
  projectRoutes(app, db, full);
  costRoutes(app, db);
  return app;
}
