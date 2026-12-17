import { z } from "zod";

export const ASSET_KINDS = ["sprite", "ui", "tileset", "background", "model_geo", "model_organic", "audio_proc"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export const AssetSpecSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(ASSET_KINDS),
  name: z.string().min(1),
  description: z.string(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});
export type AssetSpec = z.infer<typeof AssetSpecSchema>;

export const GddSchema = z.object({
  coreLoop: z.string().min(1),
  controls: z.string().min(1),
  scenes: z.array(z.object({ id: z.string().min(1), name: z.string().min(1), description: z.string() })).min(1),
  assets: z.array(AssetSpecSchema),
});
export type Gdd = z.infer<typeof GddSchema>;
