import Fastify, { type FastifyInstance } from "fastify";
import type { AppConfig } from "./config.js";

export function buildApp(_config: AppConfig): FastifyInstance {
  const app = Fastify({ logger: false });
  app.get("/api/health", async () => ({ ok: true }));
  return app;
}
