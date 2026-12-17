import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { GddSchema } from "@studio/shared";
import type { Db } from "../db.js";
import { getProject } from "../pipeline/machine.js";
import { getSettings } from "../settings.js";
import { CostError, estimateCost } from "../cost/estimate.js";

const Body = z.object({ selection: z.record(z.string(), z.object({ include: z.boolean(), override: z.literal("sculta").optional() })) });

export function costRoutes(app: FastifyInstance, db: Db): void {
  app.post<{ Params: { id: string } }>("/api/projects/:id/cost/estimate", async (req, reply) => {
    const p = getProject(db, req.params.id);
    if (!p) return reply.code(404).send({ error: "not_found" });
    const body = Body.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "invalid_selection", issues: body.error.issues });
    const gdd = GddSchema.safeParse(p.stages.find((s) => s.stage === "gdd")?.data);
    if (!gdd.success) return reply.code(409).send({ error: "gdd_missing", message: "GDD belum tersedia." });
    try {
      return estimateCost(gdd.data, body.data.selection, getSettings(db).prices);
    } catch (e) {
      if (e instanceof CostError) return reply.code(422).send({ error: e.code, message: e.message });
      throw e;
    }
  });
}
