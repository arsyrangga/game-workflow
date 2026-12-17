import Fastify, { type FastifyInstance } from "fastify";
import path from "node:path";
import type { AppConfig } from "./config.js";
import { openDb, type Db } from "./db.js";
import { settingsRoutes } from "./routes/settings.js";
import { projectRoutes } from "./routes/projects.js";

export function buildApp(config: AppConfig, db: Db = openDb(path.join(config.dataDir, "studio.db"))): FastifyInstance {
  const app = Fastify({ logger: false });
  app.get("/api/health", async () => ({ ok: true }));
  settingsRoutes(app, config, db);
  projectRoutes(app, db);
  return app;
}
