import type { FastifyInstance } from "fastify";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import { getSettings, saveSettings, SettingsPatchSchema } from "../settings.js";

export function settingsRoutes(app: FastifyInstance, config: AppConfig, db: Db): void {
  app.get("/api/settings", async () => getSettings(db));
  app.put("/api/settings", async (req, reply) => {
    const parsed = SettingsPatchSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_settings", issues: parsed.error.issues });
    return saveSettings(db, parsed.data);
  });
  app.get("/api/settings/secrets", async () => ({
    llm: !!config.llmApiKey,
    openrouter: !!config.openrouterApiKey,
    tripo: !!config.tripoApiKey,
    github: !!config.githubToken,
  }));
}
