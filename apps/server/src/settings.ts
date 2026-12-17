import { z } from "zod";
import type { Db } from "./db.js";

export const SettingsSchema = z.object({
  models: z.object({ architect: z.string(), bulk: z.string() }),
  prices: z.record(z.string(), z.number().nonnegative()),
  concurrency: z.number().int().min(1).max(16),
});
export type Settings = z.infer<typeof SettingsSchema>;
export const SettingsPatchSchema = z.object({
  models: SettingsSchema.shape.models.partial().optional(),
  prices: SettingsSchema.shape.prices.optional(),
  concurrency: SettingsSchema.shape.concurrency.optional(),
});
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

const DEFAULTS: Settings = {
  models: { architect: "", bulk: "" },
  prices: { seedream: 0.02, sculta: 0 },
  concurrency: 3,
};

export function getSettings(db: Db): Settings {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'app'").get() as { value: string } | undefined;
  if (!row) return structuredClone(DEFAULTS);
  const saved = JSON.parse(row.value) as Partial<Settings>;
  return {
    models: { ...DEFAULTS.models, ...saved.models },
    prices: { ...DEFAULTS.prices, ...saved.prices },
    concurrency: saved.concurrency ?? DEFAULTS.concurrency,
  };
}

export function saveSettings(db: Db, patch: SettingsPatch): Settings {
  const cur = getSettings(db);
  const next: Settings = {
    models: { ...cur.models, ...patch.models },
    prices: { ...cur.prices, ...patch.prices },
    concurrency: patch.concurrency ?? cur.concurrency,
  };
  db.prepare("INSERT INTO settings (key, value) VALUES ('app', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(next));
  return next;
}
